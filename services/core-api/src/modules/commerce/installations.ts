// The installation add-on in the cart and the checkout (docs/design/installation.md): a cart line
// whose category names a quick-job package can take installation (N1), priced from the city's
// platform rates with the platform fee; the checkout pays it into a hold of its own (N3), and
// its commit writes the quick job beside the seller order carrying the goods (N2, N6).
import type { IdempotencyTx } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, inArray } from 'drizzle-orm';
import type {
  InstallationSite,
  PreparedInstallation,
  PricedInstallation,
} from '@platform/contracts/installations';
import type { QuickJobStatus } from '@platform/contracts/statuses';
import type { SettingsReader } from '../settings';
import type { ResolvedLine, Site } from './checkout-pricing';
import { lineKey } from './checkout-rules';
import {
  installedQuantity,
  type InstallationPackage,
  type InstallationUnavailable,
} from './installation-rules';
import type { CommercePorts, TradeBuyer } from './ports';
import { INSTALLATIONS } from './settings';
import { commerceCartInstallations } from './schema-installations';
import { commerceCartLines } from './schema-marketplace';
import type { Actor } from './store';

/** A package priced for a line: what the job is (Projects) and Catalogue's quote to freeze. */
export interface PricedInstallationQuote {
  installation: PricedInstallation;
  /** Catalogue's priced quote, frozen in the checkout's commit (K2). */
  quote: unknown;
}

/** What Commerce asks of Catalogue and Projects for installations (installation.md §6). */
export interface InstallationPorts {
  /** Catalogue: these packages, active quick jobs only. */
  packages(ids: readonly string[]): Promise<Map<string, InstallationPackage>>;
  /** Catalogue: the package for this quantity in the city (`PACKAGE_NOT_OFFERED`). */
  price(packageId: string, city: string, quantity: string): Promise<PricedInstallationQuote>;
  /** Catalogue: the quote frozen for the customer, in the checkout's transaction. */
  saveQuote(tx: IdempotencyTx, quote: unknown, customerId: string, actor: Actor): Promise<string>;
  /**
   * Projects: what the installation's hold takes, line by line (consumer-protection-2026.md
   * CP7): the work with GST and the platform fee with its GST, whose sum is the hold.
   */
  charge(installation: PricedInstallation): Promise<InstallationCharge>;
  prepareJob(
    customerId: string,
    site: InstallationSite,
    installation: PricedInstallation,
  ): Promise<PreparedInstallation>;
  commitJob(
    tx: IdempotencyTx,
    prepared: PreparedInstallation,
    link: {
      packageQuoteId: string;
      orderId: string;
      variantId: string;
      intentId: string;
      holdId: string;
    },
    actor: Actor,
  ): Promise<unknown>;
  /** Projects: the installations bought with these seller orders. */
  jobsOf(orderIds: readonly string[]): Promise<InstallationJob[]>;
}

/** CP7: an installation's hold in its lines; `holdPaise` is `workPaise + feePaise`. */
export interface InstallationCharge {
  /** The work with its GST. */
  workPaise: bigint;
  /** {Brand}'s platform fee with its GST. */
  feePaise: bigint;
  holdPaise: bigint;
}

/** An installation as the customer's order shows it. */
export interface InstallationJob {
  id: string;
  orderId: string;
  variantId: string;
  packageName: string;
  quantity: string;
  unit: string;
  status: QuickJobStatus;
  /** What its hold took: the quote's total and the platform fee with its GST. */
  amountPaise: bigint;
  startsAt: Date | null;
}

/** A cart line's installation: offered, ticked or not, or ticked and not available now. */
export interface InstallationOffer {
  selected: boolean;
  packageName: string;
  quantity: string | null;
  unit: string;
  /** The hold: the work and the platform fee, each with GST; null while not available. */
  amountPaise: bigint | null;
  /** CP7: the work with GST, and the platform fee with its GST, of `amountPaise`. */
  workPaise: bigint | null;
  feePaise: bigint | null;
  unavailable: InstallationUnavailable | null;
}

/** A checkout's installation, prepared before its transaction. */
export interface CheckoutInstallation {
  variantId: string;
  /** The seller order carrying its goods, by the consignment's key. */
  orderKey: string;
  quote: unknown;
  job: PreparedInstallation;
}

const notOffered = () =>
  new AppError('INSTALLATION_NOT_OFFERED', 422, 'This item does not take installation.');

/** No installations wired: nothing is offered (tests and services without Projects). */
export const noInstallations: InstallationPorts = {
  packages: async () => new Map(),
  price: async () => {
    throw notOffered();
  },
  saveQuote: async () => {
    throw notOffered();
  },
  charge: async () => ({ workPaise: 0n, feePaise: 0n, holdPaise: 0n }),
  prepareJob: async () => {
    throw notOffered();
  },
  commitJob: async () => undefined,
  jobsOf: async () => [],
};

const goods = (line: ResolvedLine) => !line.sample && line.variant !== undefined;
const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof AppError && codes.includes(error.code);

export function createInstallations(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  installations?: InstallationPorts | undefined;
  settings: SettingsReader;
}) {
  const { db, clock, ports } = deps;
  const installs = deps.installations ?? noInstallations;

  const selected = async (customerId: string): Promise<Set<string>> =>
    new Set(
      (
        await db
          .select({ variantId: commerceCartInstallations.variantId })
          .from(commerceCartInstallations)
          .where(eq(commerceCartInstallations.customerId, customerId))
      ).map((r) => r.variantId),
    );

  /** N1: each goods line's package priced for its quantity in the city, ticked or not. */
  async function priceLines(
    lines: readonly ResolvedLine[],
    city: string,
    buyer: TradeBuyer | null,
    ticked: ReadonlySet<string>,
  ) {
    const wanted = lines.filter((l) => goods(l) && l.variant!.installationPackageId);
    const packages = await installs.packages(wanted.map((l) => l.variant!.installationPackageId!));
    const out = new Map<string, InstallationOffer & { priced?: PricedInstallationQuote }>();
    for (const line of wanted) {
      const pkg = packages.get(line.variant!.installationPackageId!);
      if (!pkg) continue;
      const base = {
        selected: ticked.has(line.variantId),
        packageName: pkg.name,
        unit: pkg.unit,
        quantity: null,
        amountPaise: null,
        workPaise: null,
        feePaise: null,
      };
      // Q7: a business's checkout takes no installation in R2-17.
      if (buyer) {
        out.set(line.variantId, { ...base, unavailable: 'trade_buyer' });
        continue;
      }
      const measured = installedQuantity(
        {
          quantity: line.quantity,
          netQuantity: line.variant!.netQuantity ?? null,
          netQuantityUnit: line.variant!.netQuantityUnit ?? null,
        },
        pkg,
      );
      if ('unavailable' in measured) {
        out.set(line.variantId, { ...base, unavailable: measured.unavailable });
        continue;
      }
      try {
        const priced = await installs.price(pkg.id, city, measured.quantity);
        const charge = await installs.charge(priced.installation);
        out.set(line.variantId, {
          ...base,
          quantity: measured.quantity,
          amountPaise: charge.holdPaise,
          workPaise: charge.workPaise,
          feePaise: charge.feePaise,
          unavailable: null,
          priced,
        });
      } catch (error) {
        if (!isCode(error, 'PACKAGE_NOT_OFFERED', 'NOT_FOUND', 'SERVICE_UNAVAILABLE')) {
          throw error;
        }
        out.set(line.variantId, {
          ...base,
          quantity: measured.quantity,
          unavailable: 'not_offered',
        });
      }
    }
    return out;
  }

  return {
    /** Tick installation for a cart line that takes it (N1); answers nothing, the cart follows. */
    async select(customerId: string, variantId: string): Promise<void> {
      const [line] = await db
        .select({ variantId: commerceCartLines.variantId })
        .from(commerceCartLines)
        .where(
          and(
            eq(commerceCartLines.customerId, customerId),
            eq(commerceCartLines.variantId, variantId),
          ),
        );
      const [variant] = line ? await ports.variants([variantId]) : [];
      if (!variant?.installationPackageId) throw notOffered();
      await db
        .insert(commerceCartInstallations)
        .values({ customerId, variantId, createdAt: clock.now() })
        .onConflictDoNothing();
    },

    async unselect(customerId: string, variantId: string): Promise<void> {
      await db
        .delete(commerceCartInstallations)
        .where(
          and(
            eq(commerceCartInstallations.customerId, customerId),
            eq(commerceCartInstallations.variantId, variantId),
          ),
        );
    },

    /** The cart's installations, by variant, priced for the site's city (or the launch city). */
    async forCart(
      customerId: string,
      lines: readonly ResolvedLine[],
      city: string,
      buyer: TradeBuyer | null,
    ): Promise<Map<string, InstallationOffer>> {
      return priceLines(lines, city, buyer, await selected(customerId));
    },

    /**
     * N1–N3: the ticked installations priced again for the site and prepared as jobs before the
     * checkout's transaction; one no longer offered refuses the checkout (`CART_INVALID`).
     */
    async prepare(
      customerId: string,
      lines: readonly ResolvedLine[],
      site: Site,
      buyer: TradeBuyer | null,
    ): Promise<CheckoutInstallation[]> {
      const ticked = await selected(customerId);
      const offers = await priceLines(lines, site.city, buyer, ticked);
      const chosen = [...offers].filter(([, o]) => o.selected);
      const unavailable = chosen.filter(([, o]) => o.unavailable !== null || !o.priced);
      if (unavailable.length > 0) {
        throw new AppError('CART_INVALID', 422, 'Some installations cannot be bought now.', {
          lines: unavailable.map(([variantId]) => ({
            variantId,
            problems: ['installation_unavailable'],
          })),
        });
      }
      const most = deps.settings.at(INSTALLATIONS);
      if (chosen.length > most) {
        throw new AppError(
          'INSTALLATION_LIMIT',
          409,
          `Add installation to at most ${most} items in one order.`,
        );
      }
      const keyOf = new Map(
        lines.filter(goods).map((l) => [
          l.variantId,
          lineKey({
            sellerOrgId: l.offer!.sellerOrgId,
            locationId: l.location?.id ?? null,
            sample: false,
          }),
        ]),
      );
      const where: InstallationSite = {
        addressId: site.id,
        city: site.city,
        pincode: site.pincode,
        siteStateCode: site.siteStateCode,
      };
      return Promise.all(
        chosen.map(async ([variantId, offer]) => ({
          variantId,
          orderKey: keyOf.get(variantId)!,
          quote: offer.priced!.quote,
          job: await installs.prepareJob(customerId, where, offer.priced!.installation),
        })),
      );
    },

    /** The checkout's commit: each quote frozen and its job written beside its goods (N2, N6). */
    async commit(
      tx: IdempotencyTx,
      prepared: readonly CheckoutInstallation[],
      link: {
        customerId: string;
        intentId: string;
        orderIdOf: (key: string) => string;
        holdOf: (jobId: string) => string | undefined;
      },
      actor: Actor,
    ): Promise<void> {
      for (const item of prepared) {
        const holdId = link.holdOf(item.job.jobId);
        if (!holdId) throw new Error(`Payments opened no hold for ${item.job.jobId}`);
        const packageQuoteId = await installs.saveQuote(tx, item.quote, link.customerId, actor);
        await installs.commitJob(
          tx,
          item.job,
          {
            packageQuoteId,
            orderId: link.orderIdOf(item.orderKey),
            variantId: item.variantId,
            intentId: link.intentId,
            holdId,
          },
          actor,
        );
      }
      if (prepared.length > 0) {
        await (tx as Tx).delete(commerceCartInstallations).where(
          and(
            eq(commerceCartInstallations.customerId, link.customerId),
            inArray(
              commerceCartInstallations.variantId,
              prepared.map((p) => p.variantId),
            ),
          ),
        );
      }
    },

    jobsOf: (orderIds: readonly string[]) => installs.jobsOf(orderIds),
  };
}

export type Installations = ReturnType<typeof createInstallations>;
