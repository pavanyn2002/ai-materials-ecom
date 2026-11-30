// Supply-chain roles in Network (docs/design/supply-chain.md): a seller organisation claims a
// brand and Ops verify it (S1, S2); the brand marks its restricted lines (S5) and authorises
// distributors and dealers by GSTIN per region (S3, S4); and the answers Commerce and Pricing ask
// for: whether a line may be bought and at which dealer tier, the badges, a dealer's upstream.
import { AppError, newId } from '@platform/kernel';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { networkParties } from './schema';
import type { Actor, Store, Tx } from './store';
import { isUniqueViolation } from './store';
import { gstStates, PLACE_KINDS } from '../pricing';
import {
  AUTHORISATION,
  BRAND,
  brandKey,
  decideLine,
  PARTNER_KINDS,
  sharedStates,
  type AuthorisationFacts,
  type AuthorisationRole,
  type BrandStatus,
  type LineDecision,
} from './supply-rules';
import { mergeBadges } from './brand-letter-rules';
import { networkBrandLetters } from './brand-letter-schema';
import { istDay } from './brand-letters';
import {
  networkBrandAuthorisations,
  networkBrands,
  type AuthorisationRow,
  type BrandRow,
} from './supply-schema';

/** What the supply chain asks of Catalogue and Pricing (§6), wired in app.ts. */
export interface SupplyPorts {
  /** Catalogue: each product's brand, page and title; an unknown product is absent. */
  productFacts(productIds: readonly string[]): Promise<Map<string, ProductFacts>>;
  /**
   * Pricing: the distributor's B2B discount for the tier on each of these products (its product
   * row, else its brand-wide row); a product its list does not price is absent (S6).
   */
  b2bDiscounts(
    sellerOrgId: string,
    brandId: string,
    tier: string,
    productIds: readonly string[],
  ): Promise<Map<string, number>>;
  /** Pricing: the distributor's lists, by brand and tier, for its dealers' view (S7). */
  b2bLists(sellerOrgId: string): Promise<B2bListSummary[]>;
}

export interface ProductFacts {
  brand: string;
  slug: string;
  title: string;
}

export interface B2bListSummary {
  brandId: string;
  tier: string;
  brandDiscountBps: number | null;
  products: { productId: string; discountBps: number }[];
}

export const noSupplyPorts: SupplyPorts = {
  productFacts: async () => new Map(),
  b2bDiscounts: async () => new Map(),
  b2bLists: async () => [],
};

export type Brand = BrandRow;
export interface Authorisation extends AuthorisationRow {
  partner: { legalName: string; gstin: string | null; kind: string };
}

/** One cart line as the supply chain decides it (Commerce's port). */
export interface SupplyLine {
  sellerOrgId: string;
  productId: string;
  brand: string;
}
export interface SupplyLineTerms {
  restricted: boolean;
  allowed: boolean;
  /** The distributor's B2B discount for the dealer's tier; null prices as before. */
  discountBps: number | null;
}

/** A dealer's brand and the distributors that serve it there (the upstream catalogue). */
export interface UpstreamBrand {
  brandId: string;
  brandName: string;
  tier: string | null;
  stateCodes: string[];
  restrictedProductIds: string[];
  distributors: { orgId: string; legalName: string; stateCodes: string[] }[];
}

/** A distributor's view of one dealer it serves (S7): only dealers of brands it distributes. */
export interface ServedDealer {
  brandId: string;
  brandName: string;
  dealer: { orgId: string; legalName: string; gstin: string | null };
  tier: string | null;
  stateCodes: string[];
  /** The distributor's own list for that tier; null when it has none. */
  priceList: B2bListSummary | null;
}

export interface ClaimInput {
  name: string;
  trademarkNumber: string;
}
export interface AuthoriseInput {
  gstin: string;
  role: AuthorisationRole;
  stateCodes: readonly string[];
  tier?: string | null | undefined;
}

const brandNotFound = () => new AppError('NOT_FOUND', 404, 'No such brand.');
const authorisationNotFound = () => new AppError('NOT_FOUND', 404, 'No such authorisation.');
const audited = (id: string) => ({ type: 'network_brand', id });
const normalName = (name: string) => name.trim().replace(/\s+/g, ' ');

/** A cart line with its verified brand, if any, and the brand's decision on it. */
interface DecidedLine {
  line: SupplyLine;
  brand: BrandRow | undefined;
  decision: LineDecision | undefined;
}
/** One Pricing read per distributor, brand and dealer tier. */
const discountKey = (line: SupplyLine, brand: BrandRow, tier: string) =>
  `${line.sellerOrgId}|${brand.id}|${tier}`;

export function createSupplyService(store: Store, ports: SupplyPorts) {
  const { db, clock } = store;

  async function lockedBrand(tx: Tx, brandId: string): Promise<BrandRow> {
    const [row] = await tx
      .select()
      .from(networkBrands)
      .where(eq(networkBrands.id, brandId))
      .for('update');
    if (!row) throw brandNotFound();
    return row;
  }

  /** The organisation's own brand under its lock; another's is not found (org-scoped). */
  async function ownBrand(tx: Tx, orgId: string, brandId: string): Promise<BrandRow> {
    const brand = await lockedBrand(tx, brandId);
    if (brand.orgId !== orgId) throw brandNotFound();
    return brand;
  }

  const assertVerified = (brand: BrandRow) => {
    if (brand.status !== 'verified') {
      const message = 'Ops verify the brand first.';
      throw new AppError('BRAND_NOT_VERIFIED', 409, message, { status: brand.status });
    }
  };

  /** S4: the verified business of the role's kinds with this GSTIN; refused when there is none. */
  async function partnerFor(tx: Tx, gstin: string, role: AuthorisationRole) {
    const [partner] = await tx
      .select({ orgId: networkParties.orgId, kind: networkParties.kind })
      .from(networkParties)
      .where(
        and(
          eq(networkParties.gstin, gstin),
          eq(networkParties.status, 'verified'),
          inArray(networkParties.kind, [...PARTNER_KINDS[role]] as ('seller' | 'trade_buyer')[]),
        ),
      )
      .orderBy(asc(networkParties.kind), asc(networkParties.orgId))
      .limit(1);
    if (!partner) {
      const message =
        role === 'distributor'
          ? 'No verified seller has this GSTIN.'
          : 'No verified seller or trade account has this GSTIN.';
      throw new AppError('PARTNER_NOT_FOUND', 422, message);
    }
    return partner;
  }

  /** S6: the distributors' B2B discounts for the decided lines, one Pricing read per key. */
  async function tierDiscounts(decided: readonly DecidedLine[]) {
    const discounts = new Map<string, Map<string, number>>();
    for (const { line, brand, decision } of decided) {
      if (!brand || !decision?.tier) continue;
      const key = discountKey(line, brand, decision.tier);
      if (discounts.has(key)) continue;
      const productIds = decided
        .filter((d) => d.brand?.id === brand.id && d.line.sellerOrgId === line.sellerOrgId)
        .map((d) => d.line.productId);
      discounts.set(
        key,
        await ports.b2bDiscounts(line.sellerOrgId, brand.id, decision.tier, productIds),
      );
    }
    return discounts;
  }

  /** Active authorisations of verified brands, with these filters. */
  async function activeAuths(filter: {
    brandIds?: readonly string[];
    partnerOrgIds?: readonly string[];
    role?: AuthorisationRole;
  }): Promise<(AuthorisationFacts & { brandName: string })[]> {
    if (filter.brandIds?.length === 0 || filter.partnerOrgIds?.length === 0) return [];
    const rows = await db
      .select({
        brandId: networkBrandAuthorisations.brandId,
        brandName: networkBrands.name,
        partnerOrgId: networkBrandAuthorisations.partnerOrgId,
        role: networkBrandAuthorisations.role,
        stateCodes: networkBrandAuthorisations.stateCodes,
        tier: networkBrandAuthorisations.tier,
      })
      .from(networkBrandAuthorisations)
      .innerJoin(networkBrands, eq(networkBrands.id, networkBrandAuthorisations.brandId))
      .where(
        and(
          eq(networkBrandAuthorisations.status, 'active'),
          eq(networkBrands.status, 'verified'),
          filter.brandIds
            ? inArray(networkBrandAuthorisations.brandId, [...filter.brandIds])
            : undefined,
          filter.partnerOrgIds
            ? inArray(networkBrandAuthorisations.partnerOrgId, [...filter.partnerOrgIds])
            : undefined,
          filter.role ? eq(networkBrandAuthorisations.role, filter.role) : undefined,
        ),
      );
    return rows;
  }

  async function legalNames(orgIds: readonly string[]) {
    if (orgIds.length === 0)
      return new Map<string, { legalName: string; gstin: string | null; kind: string }>();
    const rows = await db
      .select({
        orgId: networkParties.orgId,
        legalName: networkParties.legalName,
        gstin: networkParties.gstin,
        kind: networkParties.kind,
      })
      .from(networkParties)
      .where(inArray(networkParties.orgId, [...new Set(orgIds)]));
    return new Map(rows.map((r) => [r.orgId, r]));
  }

  async function withPartners(rows: readonly AuthorisationRow[]): Promise<Authorisation[]> {
    const names = await legalNames(rows.map((r) => r.partnerOrgId));
    return rows.map((r) => ({
      ...r,
      partner: names.get(r.partnerOrgId) ?? { legalName: '', gstin: null, kind: 'seller' },
    }));
  }

  return {
    /** S1: a verified seller claims a brand; Ops decide. A name taken by another is refused. */
    async claimBrand(orgId: string, input: ClaimInput, actor: Actor): Promise<Brand> {
      const name = normalName(input.name);
      return db.transaction(async (tx) => {
        const party = await store.lock(tx, orgId);
        if (party.kind !== 'seller' || party.status !== 'verified') {
          const message = 'Only a verified seller can claim a brand.';
          throw new AppError('BRAND_OWNER_INVALID', 422, message);
        }
        const now = clock.now();
        const row = {
          id: newId('brn'),
          orgId,
          name,
          nameKey: brandKey(name),
          trademarkNumber: input.trademarkNumber,
          status: 'pending' as BrandStatus,
          restrictedProductIds: [],
          createdBy: actor.id ?? 'system',
          createdAt: now,
          updatedAt: now,
        };
        try {
          await tx.insert(networkBrands).values(row);
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          throw new AppError('BRAND_TAKEN', 409, 'This brand is already claimed.');
        }
        await store.audit(tx, actor, 'network.brand.claimed', audited(row.id), {
          orgId,
          name,
        });
        const [saved] = await tx.select().from(networkBrands).where(eq(networkBrands.id, row.id));
        return saved!;
      });
    },

    /** Brands by id (any status), for Pricing's product check. */
    brandsById: (ids: readonly string[]): Promise<Brand[]> =>
      ids.length === 0
        ? Promise.resolve([])
        : db
            .select()
            .from(networkBrands)
            .where(inArray(networkBrands.id, [...ids])),

    /** The organisation's brand claims, newest first. */
    brandsOf: (orgId: string): Promise<Brand[]> =>
      db
        .select()
        .from(networkBrands)
        .where(eq(networkBrands.orgId, orgId))
        .orderBy(desc(networkBrands.createdAt), desc(networkBrands.id)),

    /** The restricted lines' pages and titles, for the brand's own screen. */
    lineFacts: (productIds: readonly string[]) => ports.productFacts(productIds),

    /** Ops' queue: claims by status, oldest first, with the owner's legal name. */
    async opsBrands(status: BrandStatus | undefined) {
      const rows = await db
        .select()
        .from(networkBrands)
        .where(status ? eq(networkBrands.status, status) : undefined)
        .orderBy(asc(networkBrands.createdAt), asc(networkBrands.id))
        .limit(200);
      const names = await legalNames(rows.map((r) => r.orgId));
      return rows.map((r) => ({ brand: r, ownerName: names.get(r.orgId)?.legalName ?? '' }));
    },

    /** S1: Ops verify or reject a claim, or revoke a verified brand (its authorisations lapse). */
    async decideBrand(
      brandId: string,
      decision: 'approve' | 'reject' | 'revoke',
      note: string,
      actor: Actor,
    ): Promise<Brand> {
      const to: BrandStatus =
        decision === 'approve' ? 'verified' : decision === 'reject' ? 'rejected' : 'revoked';
      return db.transaction(async (tx) => {
        const brand = await lockedBrand(tx, brandId);
        BRAND.assert(brand.status, to);
        const now = clock.now();
        const [row] = await tx
          .update(networkBrands)
          .set({
            status: to,
            statusNote: note,
            decidedBy: actor.id ?? null,
            decidedAt: now,
            updatedAt: now,
          })
          .where(eq(networkBrands.id, brandId))
          .returning();
        await store.audit(tx, actor, 'network.brand.decided', audited(brandId), {
          from: brand.status,
          to,
          noteLength: note.length,
        });
        return row!;
      });
    },

    /** S5: the brand's restricted lines, replaced whole; each must be a product of the brand. */
    async setRestrictedLines(
      orgId: string,
      brandId: string,
      productIds: readonly string[],
      actor: Actor,
    ): Promise<Brand> {
      const wanted = [...new Set(productIds)].sort();
      const facts = await ports.productFacts(wanted);
      return db.transaction(async (tx) => {
        const brand = await ownBrand(tx, orgId, brandId);
        assertVerified(brand);
        const foreign = wanted.filter(
          (id) => brandKey(facts.get(id)?.brand ?? '') !== brand.nameKey,
        );
        if (foreign.length > 0) {
          const message = `Only ${brand.name}'s own products can be restricted.`;
          throw new AppError('PRODUCT_NOT_OF_BRAND', 422, message, { productIds: foreign });
        }
        const [row] = await tx
          .update(networkBrands)
          .set({ restrictedProductIds: wanted, updatedAt: clock.now() })
          .where(eq(networkBrands.id, brandId))
          .returning();
        await store.audit(tx, actor, 'network.brand.lines_set', audited(brandId), {
          from: brand.restrictedProductIds.length,
          to: wanted.length,
        });
        return row!;
      });
    },

    /** The brand's authorisations, active first, with each partner's name and GSTIN. */
    async authorisationsOf(orgId: string, brandId: string): Promise<Authorisation[]> {
      const [brand] = await db.select().from(networkBrands).where(eq(networkBrands.id, brandId));
      if (!brand || brand.orgId !== orgId) throw brandNotFound();
      const rows = await db
        .select()
        .from(networkBrandAuthorisations)
        .where(eq(networkBrandAuthorisations.brandId, brandId))
        .orderBy(
          asc(networkBrandAuthorisations.status),
          desc(networkBrandAuthorisations.createdAt),
          desc(networkBrandAuthorisations.id),
        );
      return withPartners(rows);
    },

    /**
     * S3, S4: the brand authorises a verified business, found by its GSTIN, as a distributor (a
     * seller) or a dealer (a seller or trade buyer) for these states; dealers carry a tier.
     */
    async authorise(
      orgId: string,
      brandId: string,
      input: AuthoriseInput,
      actor: Actor,
    ): Promise<Authorisation> {
      const stateCodes = [...new Set(input.stateCodes)].sort();
      // A new authorisation names states in use (adaptability.md §4.1); stored ones keep theirs.
      const states = gstStates(store.settings);
      const unknown = stateCodes.filter((code) => !states.inUse(code, PLACE_KINDS));
      if (unknown.length > 0) {
        const message = `Not a state or UT in use: ${unknown.join(', ')}.`;
        throw new AppError('STATE_UNKNOWN', 422, message, { stateCodes: unknown });
      }
      const tier = input.role === 'dealer' ? (input.tier ?? null) : null;
      if (input.role === 'distributor' && input.tier) {
        throw new AppError('TIER_NOT_ALLOWED', 422, 'Only dealers have a tier.');
      }
      const row = await db.transaction(async (tx) => {
        const brand = await ownBrand(tx, orgId, brandId);
        assertVerified(brand);
        const partner = await partnerFor(tx, input.gstin, input.role);
        const now = clock.now();
        const values = {
          id: newId('bau'),
          brandId,
          partnerOrgId: partner.orgId,
          role: input.role,
          stateCodes,
          tier,
          status: 'active' as const,
          createdBy: actor.id ?? 'system',
          createdAt: now,
        };
        try {
          await tx.insert(networkBrandAuthorisations).values(values);
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          const message = 'This business already holds that authorisation; revoke it first.';
          throw new AppError('ALREADY_AUTHORISED', 409, message);
        }
        await store.audit(tx, actor, 'network.brand.authorised', audited(brandId), {
          authorisationId: values.id,
          partnerOrgId: partner.orgId,
          role: input.role,
          stateCodes,
          tier,
        });
        const [saved] = await tx
          .select()
          .from(networkBrandAuthorisations)
          .where(eq(networkBrandAuthorisations.id, values.id));
        return saved!;
      });
      return (await withPartners([row]))[0]!;
    },

    /** S3: the brand revokes an authorisation; carts priced on it are checked again. */
    async revoke(
      orgId: string,
      brandId: string,
      authorisationId: string,
      note: string,
      actor: Actor,
    ): Promise<Authorisation> {
      const row = await db.transaction(async (tx) => {
        await ownBrand(tx, orgId, brandId);
        const [auth] = await tx
          .select()
          .from(networkBrandAuthorisations)
          .where(
            and(
              eq(networkBrandAuthorisations.id, authorisationId),
              eq(networkBrandAuthorisations.brandId, brandId),
            ),
          )
          .for('update');
        if (!auth) throw authorisationNotFound();
        AUTHORISATION.assert(auth.status, 'revoked');
        const now = clock.now();
        const [updated] = await tx
          .update(networkBrandAuthorisations)
          .set({ status: 'revoked', revokedBy: actor.id ?? null, revokedAt: now, revokeNote: note })
          .where(eq(networkBrandAuthorisations.id, authorisationId))
          .returning();
        await store.audit(tx, actor, 'network.brand.authorisation_revoked', audited(brandId), {
          authorisationId,
          noteLength: note.length,
        });
        return updated!;
      });
      return (await withPartners([row]))[0]!;
    },

    /** The authorisations an organisation holds, of verified brands, with the brands' names. */
    async heldBy(orgId: string) {
      const rows = await db
        .select({
          id: networkBrandAuthorisations.id,
          brandId: networkBrandAuthorisations.brandId,
          brandName: networkBrands.name,
          brandOrgId: networkBrands.orgId,
          role: networkBrandAuthorisations.role,
          stateCodes: networkBrandAuthorisations.stateCodes,
          tier: networkBrandAuthorisations.tier,
          createdAt: networkBrandAuthorisations.createdAt,
        })
        .from(networkBrandAuthorisations)
        .innerJoin(networkBrands, eq(networkBrands.id, networkBrandAuthorisations.brandId))
        .where(
          and(
            eq(networkBrandAuthorisations.partnerOrgId, orgId),
            eq(networkBrandAuthorisations.status, 'active'),
            eq(networkBrands.status, 'verified'),
          ),
        )
        .orderBy(asc(networkBrands.nameKey), asc(networkBrandAuthorisations.role));
      return rows;
    },

    /** Whether the organisation is an active distributor of the verified brand (Pricing, S6). */
    async isDistributor(orgId: string, brandId: string): Promise<boolean> {
      const auths = await activeAuths({
        brandIds: [brandId],
        partnerOrgIds: [orgId],
        role: 'distributor',
      });
      return auths.length > 0;
    },

    /**
     * S7: the dealers a distributor serves (of brands it distributes, in states both cover), with
     * its own list for each dealer's tier. Never another distributor's prices.
     */
    async dealersOf(distributorOrgId: string): Promise<ServedDealer[]> {
      const mine = await activeAuths({ partnerOrgIds: [distributorOrgId], role: 'distributor' });
      if (mine.length === 0) return [];
      const dealers = await activeAuths({
        brandIds: [...new Set(mine.map((a) => a.brandId))],
        role: 'dealer',
      });
      const [lists, names] = await Promise.all([
        ports.b2bLists(distributorOrgId),
        legalNames(dealers.map((d) => d.partnerOrgId)),
      ]);
      return dealers.flatMap((d) => {
        const own = mine.find((m) => m.brandId === d.brandId)!;
        const states = sharedStates(own.stateCodes, d.stateCodes);
        if (states.length === 0 || d.partnerOrgId === distributorOrgId) return [];
        const party = names.get(d.partnerOrgId);
        return [
          {
            brandId: d.brandId,
            brandName: d.brandName,
            dealer: {
              orgId: d.partnerOrgId,
              legalName: party?.legalName ?? '',
              gstin: party?.gstin ?? null,
            },
            tier: d.tier,
            stateCodes: states,
            priceList: lists.find((l) => l.brandId === d.brandId && l.tier === d.tier) ?? null,
          },
        ];
      });
    },

    /** A dealer's brands and the distributors authorised where it is (its upstream catalogue). */
    async upstream(dealerOrgId: string): Promise<UpstreamBrand[]> {
      const mine = await activeAuths({ partnerOrgIds: [dealerOrgId], role: 'dealer' });
      if (mine.length === 0) return [];
      const brandIds = [...new Set(mine.map((a) => a.brandId))];
      const [distributors, brands] = await Promise.all([
        activeAuths({ brandIds, role: 'distributor' }),
        db.select().from(networkBrands).where(inArray(networkBrands.id, brandIds)),
      ]);
      const names = await legalNames(distributors.map((d) => d.partnerOrgId));
      return mine.map((m) => {
        const brand = brands.find((b) => b.id === m.brandId)!;
        return {
          brandId: m.brandId,
          brandName: m.brandName,
          tier: m.tier,
          stateCodes: [...m.stateCodes],
          restrictedProductIds: [...brand.restrictedProductIds],
          distributors: distributors
            .filter((d) => d.brandId === m.brandId && d.partnerOrgId !== dealerOrgId)
            .flatMap((d) => {
              const states = sharedStates(d.stateCodes, m.stateCodes);
              return states.length === 0
                ? []
                : [
                    {
                      orgId: d.partnerOrgId,
                      legalName: names.get(d.partnerOrgId)?.legalName ?? '',
                      stateCodes: states,
                    },
                  ];
            }),
        };
      });
    },

    /**
     * S5, S6 for Commerce: each line's restriction and B2B discount for this buyer at this state
     * (null: the cart has no address yet). A line of no verified brand is open and unpriced.
     */
    async supplyTerms(
      buyerOrgId: string | null,
      stateCode: string | null,
      lines: readonly SupplyLine[],
    ): Promise<SupplyLineTerms[]> {
      const open: SupplyLineTerms = { restricted: false, allowed: true, discountBps: null };
      if (lines.length === 0) return [];
      const keys = [...new Set(lines.map((l) => brandKey(l.brand)))];
      const brands = await db
        .select()
        .from(networkBrands)
        .where(and(inArray(networkBrands.nameKey, keys), eq(networkBrands.status, 'verified')));
      if (brands.length === 0) return lines.map(() => open);
      const parties = [
        ...new Set([...lines.map((l) => l.sellerOrgId), ...(buyerOrgId ? [buyerOrgId] : [])]),
      ];
      const auths = await activeAuths({
        brandIds: brands.map((b) => b.id),
        partnerOrgIds: parties,
      });
      const decided = lines.map((line): DecidedLine => {
        const brand = brands.find((b) => b.nameKey === brandKey(line.brand));
        if (!brand) return { line, brand: undefined, decision: undefined };
        const decision = decideLine({
          brandId: brand.id,
          restricted: brand.restrictedProductIds.includes(line.productId),
          sellerOrgId: line.sellerOrgId,
          buyerOrgId,
          stateCode,
          auths,
        });
        return { line, brand, decision };
      });
      const discounts = await tierDiscounts(decided);
      return decided.map(({ line, brand, decision }) => {
        if (!brand || !decision) return open;
        const discountBps = decision.tier
          ? (discounts.get(discountKey(line, brand, decision.tier))?.get(line.productId) ?? null)
          : null;
        return { restricted: decision.restricted, allowed: decision.allowed, discountBps };
      });
    },

    /** The "authorised" badges (S8): each seller's role for the brand, in any of its states. */
    async badges(
      brand: string,
      sellerOrgIds: readonly string[],
    ): Promise<Map<string, AuthorisationRole>> {
      const [row] = await db
        .select({ id: networkBrands.id })
        .from(networkBrands)
        .where(
          and(eq(networkBrands.nameKey, brandKey(brand)), eq(networkBrands.status, 'verified')),
        );
      if (sellerOrgIds.length === 0) return new Map();
      // DL10 (FG-13): a brand not on the platform badges through Ops-verified letters in force.
      if (!row) {
        const letters = await db
          .select({
            orgId: networkBrandLetters.orgId,
            role: networkBrandLetters.role,
            status: networkBrandLetters.status,
            validUntil: networkBrandLetters.validUntil,
          })
          .from(networkBrandLetters)
          .where(
            and(
              eq(networkBrandLetters.brandKey, brandKey(brand)),
              eq(networkBrandLetters.status, 'verified'),
              inArray(networkBrandLetters.orgId, [...sellerOrgIds]),
            ),
          );
        return mergeBadges(new Map(), letters, istDay(clock.now()));
      }
      const auths = await activeAuths({ brandIds: [row.id], partnerOrgIds: sellerOrgIds });
      const badges = new Map<string, AuthorisationRole>();
      // A distributor's badge wins over its dealer's.
      for (const a of auths) {
        if (a.role === 'distributor' || !badges.has(a.partnerOrgId))
          badges.set(a.partnerOrgId, a.role);
      }
      return badges;
    },

    /**
     * A catalogue merge (buyer-extras.md DL13): restricted lines naming the duplicate name the
     * kept product, once, in the merge's transaction.
     */
    async replaceRestricted(tx: Tx, duplicateId: string, keptId: string): Promise<void> {
      await tx
        .update(networkBrands)
        .set({
          restrictedProductIds: sql`array(select distinct x from unnest(array_replace(${networkBrands.restrictedProductIds}, ${duplicateId}, ${keptId})) as x order by x)`,
          updatedAt: clock.now(),
        })
        .where(sql`${duplicateId} = any(${networkBrands.restrictedProductIds})`);
    },

    /** Sellers holding an active dealer authorisation (they may buy as a business, S4). */
    async dealerSellers(orgIds: readonly string[]): Promise<Set<string>> {
      const auths = await activeAuths({ partnerOrgIds: orgIds, role: 'dealer' });
      return new Set(auths.map((a) => a.partnerOrgId));
    },
  };
}

export type SupplyService = ReturnType<typeof createSupplyService>;
