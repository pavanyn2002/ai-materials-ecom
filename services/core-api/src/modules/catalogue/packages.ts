// Service packages (docs/design/packages.md): fixed-price standard work built from work items,
// priced from a city's platform rates, and package quotes that freeze that price (K1–K5).
import { idempotent as runIdempotent, type IdempotencyTx } from '@platform/db-kit';
import { AppError, newId, stateMachine, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import {
  checkQuantity,
  MEASURED,
  offeredWith,
  packageLineAmount,
  PER_UNIT,
  pricePackage,
  type PackageSnapshot,
  type PricingInputs,
} from './package-pricing';
import type { LevyCharge } from '../pricing';
import type { SettingsReader } from '../settings';
import type { WorkUnit } from './rules';
import { PACKAGE_QUOTE_DAYS } from './settings';
import {
  cataloguePackageQuotes,
  cataloguePackages,
  catalogueServices,
  catalogueWorkItems,
  type PackageLine,
  type PackageStatus,
} from './schema';
import { createStore, notFound, type Actor, type Tx } from './store';

export type Package = typeof cataloguePackages.$inferSelect;
export type PackageQuote = typeof cataloguePackageQuotes.$inferSelect;

/** Pricing, as packages need it (packages.md §6). */
export interface PackagePorts {
  /** The platform rate in force for each work item in a city at a time. */
  platformRates(
    workItemIds: readonly string[],
    city: string,
    at: Date,
  ): Promise<Map<string, { rateId: string; ratePaise: bigint }>>;
  /** The GST rate for a SAC code at a time, in basis points; null when none is configured. */
  taxRateBps(sacCode: string, at: Date): Promise<number | null>;
  /**
   * The levies besides GST on a SAC code at a time (adaptability.md §4.2; R3-15): [] when none
   * (as shipped); undefined when one has no rate. Absent: no levies.
   */
  levies?(sacCode: string, at: Date): Promise<LevyCharge[] | undefined>;
  /** Whether a CRM lead exists, for quotes Ops makes for leads. */
  leadExists(leadId: string): Promise<boolean>;
}

export interface PackageInput {
  slug: string;
  serviceCode: string;
  name: string;
  summary: string;
  tier: string | null;
  kind: 'measured' | 'fixed';
  unit: WorkUnit;
  minQuantity: string;
  maxQuantity: string;
  lines: PackageLine[];
  /** A quick job's length in minutes, 30–480 in half hours; null for project work only. */
  jobMinutes: number | null;
}

/** Quick jobs take half an hour to a working day (Scheduling's `quick_job` bounds). */
export const JOB_MINUTES = { min: 30, max: 480, step: 30 } as const;

/** Q1: a package quote holds its price this long. */
export const QUOTE_VALID_DAYS = PACKAGE_QUOTE_DAYS.default;

export const PACKAGE = stateMachine<PackageStatus>('package', {
  draft: ['active', 'archived'],
  active: ['draft', 'archived'],
  archived: ['draft'],
});

const thousandths = (value: string) => {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
};

/** K4's shape rules, checked on every save. */
function checkShape(input: PackageInput) {
  const invalid = (message: string) => new AppError('PACKAGE_INVALID', 422, message);
  if (!MEASURED.test(input.minQuantity) || !MEASURED.test(input.maxQuantity)) {
    throw invalid('Quantities have at most two decimals.');
  }
  if (
    thousandths(input.minQuantity) <= 0n ||
    thousandths(input.minQuantity) > thousandths(input.maxQuantity)
  ) {
    throw invalid('The minimum is above zero and not above the maximum.');
  }
  if (
    input.kind === 'fixed' &&
    (input.unit !== 'nos' || input.minQuantity !== '1' || input.maxQuantity !== '1')
  ) {
    throw invalid('A fixed package is one job: unit nos, quantity 1.');
  }
  if (!input.lines.every((l) => PER_UNIT.test(l.perUnit))) {
    throw invalid('A line takes at most three decimals per unit.');
  }
  const ids = input.lines.map((l) => l.workItemId);
  if (new Set(ids).size !== ids.length) throw invalid('Each work item appears once.');
  const minutes = input.jobMinutes;
  if (
    minutes !== null &&
    (minutes < JOB_MINUTES.min || minutes > JOB_MINUTES.max || minutes % JOB_MINUTES.step !== 0)
  ) {
    throw invalid('A quick job takes 30 minutes to 8 hours, in half hours.');
  }
}

export function createPackageService(deps: {
  db: Db;
  clock: Clock;
  ports: PackagePorts;
  /** The settings register (configuration.md S3); the shipped defaults when not given. */
  settings?: SettingsReader | undefined;
}) {
  /** `catalogue.packages.quote_valid_days` in force when the quote is made (C3). */
  const quoteValidDays = (at: Date) =>
    deps.settings?.at(PACKAGE_QUOTE_DAYS, at) ?? PACKAGE_QUOTE_DAYS.default;
  const store = createStore(deps);
  const { db, clock } = deps;

  const audit = (tx: Tx, actor: Actor, action: string, id: string, after: unknown) =>
    store.audit(tx, actor, action, { type: 'catalogue_package', id }, after);

  async function lock(tx: Tx, id: string): Promise<Package> {
    const [row] = await tx
      .select()
      .from(cataloguePackages)
      .where(eq(cataloguePackages.id, id))
      .for('update');
    if (!row) throw notFound('package');
    return row;
  }

  /** K4: the service exists, and every line is one of its work items (active, on publish). */
  async function checkWorkItems(
    tx: Tx | Db,
    input: Pick<PackageInput, 'serviceCode' | 'lines'>,
    requireActive: boolean,
  ) {
    const [service] = await tx
      .select()
      .from(catalogueServices)
      .where(eq(catalogueServices.code, input.serviceCode));
    if (!service) throw notFound('service');
    if (requireActive && service.status !== 'active') {
      throw new AppError('PACKAGE_INVALID', 422, 'The service is archived.');
    }
    const ids = input.lines.map((l) => l.workItemId);
    const items = await tx
      .select()
      .from(catalogueWorkItems)
      .where(inArray(catalogueWorkItems.id, ids));
    for (const id of ids) {
      const item = items.find((i) => i.id === id);
      if (!item || item.serviceCode !== input.serviceCode) {
        throw new AppError(
          'PACKAGE_INVALID',
          422,
          `Work item ${id} is not part of ${input.serviceCode}.`,
        );
      }
      if (requireActive && item.status !== 'active') {
        throw new AppError('WORK_ITEM_INACTIVE', 422, `Work item ${item.name} is archived.`);
      }
    }
  }

  const unique = async <T>(write: () => Promise<T>): Promise<T> => {
    try {
      return await write();
    } catch (error) {
      const code = ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string }))
        .code;
      if (code === '23505') throw new AppError('CONFLICT', 409, 'A package with that slug exists.');
      throw error;
    }
  };

  /** What pricing a set of packages in a city needs, read once. */
  async function inputsFor(
    packages: readonly Package[],
    city: string,
  ): Promise<Map<string, PricingInputs>> {
    const at = clock.now();
    const ids = [...new Set(packages.flatMap((p) => p.lines.map((l) => l.workItemId)))];
    const codes = [...new Set(packages.map((p) => p.serviceCode))];
    const [rates, items, services] = await Promise.all([
      deps.ports.platformRates(ids, city, at),
      ids.length
        ? db.select().from(catalogueWorkItems).where(inArray(catalogueWorkItems.id, ids))
        : [],
      codes.length
        ? db.select().from(catalogueServices).where(inArray(catalogueServices.code, codes))
        : [],
    ]);
    const workItems = new Map(items.map((i) => [i.id, { name: i.name, unit: i.unit }]));
    // K3: an archived service, or one whose SAC code has no GST rate, is not offered; one such
    // service never stops the others from being listed.
    const sac = new Map<string, number | null>();
    // R3-15: each service's levies besides GST; null (not offered) when one has no rate.
    const levies = new Map<string, readonly LevyCharge[] | null>();
    for (const service of services) {
      sac.set(
        service.code,
        service.status === 'active' ? await deps.ports.taxRateBps(service.sacCode, at) : null,
      );
      if (deps.ports.levies) {
        levies.set(service.code, (await deps.ports.levies(service.sacCode, at)) ?? null);
      }
    }
    return new Map(
      packages.map((p) => {
        const charged = levies.get(p.serviceCode);
        return [
          p.id,
          {
            rates,
            workItems,
            sacRateBps: sac.get(p.serviceCode) ?? null,
            ...(charged === null || charged?.length ? { levies: charged } : {}),
            at,
          },
        ];
      }),
    );
  }

  async function activeBySlug(slug: string): Promise<Package> {
    const [row] = await db.select().from(cataloguePackages).where(eq(cataloguePackages.slug, slug));
    if (!row || row.status !== 'active') throw notFound('package');
    return row;
  }

  async function price(pkg: Package, city: string, quantity: string) {
    const inputs = (await inputsFor([pkg], city)).get(pkg.id)!;
    return pricePackage(pkg, city, quantity, inputs);
  }

  return {
    list: (status?: PackageStatus) =>
      db
        .select()
        .from(cataloguePackages)
        .where(status ? eq(cataloguePackages.status, status) : undefined)
        .orderBy(asc(cataloguePackages.serviceCode), asc(cataloguePackages.name)),

    async get(id: string): Promise<Package> {
      const [row] = await db.select().from(cataloguePackages).where(eq(cataloguePackages.id, id));
      if (!row) throw notFound('package');
      return row;
    },

    async create(input: PackageInput, actor: Actor): Promise<Package> {
      checkShape(input);
      await checkWorkItems(db, input, false);
      return unique(() =>
        db.transaction(async (tx) => {
          const now = clock.now();
          const [row] = await tx
            .insert(cataloguePackages)
            .values({
              id: newId('pkg'),
              ...input,
              status: 'draft',
              version: 0,
              createdBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(tx, actor, 'catalogue.package.created', row!.id, { slug: input.slug });
          return row as Package;
        }),
      );
    },

    /** K5: only a draft is edited; take an active package back to draft first. */
    async update(id: string, input: PackageInput, actor: Actor): Promise<Package> {
      checkShape(input);
      await checkWorkItems(db, input, false);
      return unique(() =>
        db.transaction(async (tx) => {
          const current = await lock(tx, id);
          if (current.status !== 'draft') {
            throw new AppError(
              'PACKAGE_NOT_DRAFT',
              409,
              'Take the package back to draft to edit it.',
            );
          }
          const [row] = await tx
            .update(cataloguePackages)
            .set({ ...input, updatedAt: clock.now() })
            .where(eq(cataloguePackages.id, id))
            .returning();
          await audit(tx, actor, 'catalogue.package.updated', id, { slug: input.slug });
          return row as Package;
        }),
      );
    },

    async setStatus(id: string, to: PackageStatus, actor: Actor): Promise<Package> {
      return db.transaction(async (tx) => {
        const current = await lock(tx, id);
        PACKAGE.assert(current.status, to);
        if (to === 'active') {
          await checkWorkItems(tx, current, true);
          const [service] = await tx
            .select({ sacCode: catalogueServices.sacCode })
            .from(catalogueServices)
            .where(eq(catalogueServices.code, current.serviceCode));
          if ((await deps.ports.taxRateBps(service!.sacCode, clock.now())) === null) {
            throw new AppError(
              'PACKAGE_INVALID',
              422,
              'The service has no GST rate for its SAC code.',
            );
          }
        }
        const [row] = await tx
          .update(cataloguePackages)
          .set({
            status: to,
            version: to === 'active' ? current.version + 1 : current.version,
            updatedAt: clock.now(),
          })
          .where(eq(cataloguePackages.id, id))
          .returning();
        await audit(tx, actor, 'catalogue.package.status_changed', id, {
          from: current.status,
          to,
        });
        return row as Package;
      });
    },

    /** K3: active packages offered in the city, with the price per unit and the lowest price. */
    async offered(city: string, serviceCode?: string, quickJobsOnly = false) {
      const active = await db
        .select()
        .from(cataloguePackages)
        .where(
          and(
            eq(cataloguePackages.status, 'active'),
            serviceCode ? eq(cataloguePackages.serviceCode, serviceCode) : undefined,
            quickJobsOnly ? isNotNull(cataloguePackages.jobMinutes) : undefined,
          ),
        )
        .orderBy(asc(cataloguePackages.serviceCode), asc(cataloguePackages.name));
      const inputs = await inputsFor(active, city);
      return active.flatMap((pkg) => {
        const forPkg = inputs.get(pkg.id)!;
        if (!offeredWith(pkg, forPkg)) return [];
        const perUnit = pkg.lines.reduce(
          (sum, line) =>
            sum +
            packageLineAmount(forPkg.rates.get(line.workItemId)!.ratePaise, '1', line.perUnit),
          0n,
        );
        const lowest = pricePackage(pkg, city, pkg.minQuantity, forPkg);
        return [{ pkg, perUnitPaise: perUnit, fromTotalPaise: lowest.totals.totalPaise }];
      });
    },

    /** The price for a quantity, without a snapshot (§4). */
    async preview(slug: string, city: string, quantity: string) {
      const pkg = await activeBySlug(slug);
      checkQuantity(pkg, quantity);
      return price(pkg, city, quantity);
    },

    /**
     * The price a quote will freeze (§4), read before any transaction so a quote request holds
     * one connection only while it writes (ADR-0023).
     */
    async priceQuote(slug: string, city: string, quantity: string) {
      const pkg = await activeBySlug(slug);
      return { pkg, snapshot: await price(pkg, city, quantity) };
    },

    /**
     * installation.md N1, N2: an active quick-job package by id, priced for a quantity in a city
     * as a quote will freeze it (`PACKAGE_NOT_OFFERED`, `QUANTITY_OUT_OF_RANGE`).
     */
    async priceInstallation(id: string, city: string, quantity: string) {
      const [pkg] = await db.select().from(cataloguePackages).where(eq(cataloguePackages.id, id));
      if (!pkg || pkg.status !== 'active' || pkg.jobMinutes === null) throw notFound('package');
      return { pkg, snapshot: await price(pkg, city, quantity) };
    },

    /** Ops quotes only for a lead the CRM has. */
    async checkLead(leadId: string): Promise<void> {
      if (!(await deps.ports.leadExists(leadId))) throw notFound('lead');
    },

    /**
     * K1, K2: freezes a priced quote, in the caller's transaction when it has one (an idempotent
     * request). The package is re-read under a share lock: a quote is refused if the package was
     * unpublished or republished since it was priced.
     */
    async saveQuote(
      priced: { pkg: Package; snapshot: PackageSnapshot },
      subject: { kind: 'user' | 'ops'; ref: string },
      actor: Actor,
      tx?: IdempotencyTx,
    ): Promise<PackageQuote> {
      const exec = tx ?? db;
      const [current] = await exec
        .select({ status: cataloguePackages.status, version: cataloguePackages.version })
        .from(cataloguePackages)
        .where(eq(cataloguePackages.id, priced.pkg.id))
        .for('share');
      if (current?.status !== 'active' || current.version !== priced.pkg.version) {
        throw new AppError('PACKAGE_CHANGED', 409, 'The package changed; ask for the price again.');
      }
      const { snapshot } = priced;
      const now = clock.now();
      const [row] = await exec
        .insert(cataloguePackageQuotes)
        .values({
          id: newId('pkq'),
          packageId: priced.pkg.id,
          packageVersion: priced.pkg.version,
          city: snapshot.city,
          quantity: snapshot.quantity,
          subjectKind: subject.kind,
          subjectRef: subject.ref,
          snapshot,
          totalPaise: BigInt(snapshot.totals.totalPaise),
          validUntil: new Date(now.getTime() + quoteValidDays(now) * 86_400_000),
          createdBy: actor.userId,
          createdAt: now,
        })
        .returning();
      return row as PackageQuote;
    },

    async getQuote(id: string): Promise<PackageQuote> {
      const [row] = await db
        .select()
        .from(cataloguePackageQuotes)
        .where(eq(cataloguePackageQuotes.id, id));
      if (!row) throw notFound('package quote');
      return row;
    },

    /** Stripe-style idempotent requests for quote creation (ADR-0023). */
    idempotent: <T>(
      scope: string,
      key: string | undefined,
      request: unknown,
      work: (tx: IdempotencyTx) => Promise<{ status: number; body: T }>,
    ) => runIdempotent(db, { scope, key, request, clock }, work),
  };
}

export type PackageService = ReturnType<typeof createPackageService>;
