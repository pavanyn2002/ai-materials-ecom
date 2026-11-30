// Market-rate guidance (docs/design/market-rates.md §3–§5): the refresh, nightly from 02:00 IST
// or when Ops ask, under a lease so two instances never run it at once; the settings an admin
// keeps; and the reads, the shown bands for vendors and every band with its sample for Ops.
import { writeAudit } from '@platform/db-kit';
import { AppError, istDate, istHour, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import {
  cityKey,
  DEFAULT_MARKET_RATE_SETTINGS,
  marketBands,
  marketRateSettingsProblems,
  type MarketBand,
  type MarketRateSettings,
  type SignedLine,
} from './market-rate-rules';
import {
  pricingMarketRateRuns,
  pricingMarketRates,
  type MarketRateRow,
  type MarketRateRun,
} from './market-rate-schema';
import {
  shippedSettings,
  type SettingsActor,
  type SettingsEditor,
  type SettingsReader,
} from '../settings';
import {
  publicBand,
  quotePositions,
  shownToCustomers,
  type PublicBand,
  type QuoteLines,
  type QuotePosition,
} from './price-band-rules';
import {
  FAIR_PRICE_BAND_ENABLED,
  FAIR_PRICE_BAND_MIN_CONTRACTS,
  MARKET_LOOKBACK_DAYS,
  MARKET_MAX_VENDOR_SHARE,
  MARKET_MIN_CONTRACTS,
  MARKET_MIN_VENDORS,
  MARKET_REFRESH_HOUR,
  marketRateSettingsIn,
} from './settings';

/**
 * The nightly refresh runs from this hour, India Standard Time, once per IST day (§3): the
 * register's `pricing.market_rates.refresh_hour_ist` (configuration.md S3).
 */
export const MARKET_RATES_HOUR_IST = MARKET_REFRESH_HOUR.default;
/** How long a runner holds the lease; a runner that dies frees it when this passes. */
export const MARKET_RATES_LEASE_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
const ROW_ID = 'default';
const INSERT_BATCH = 500;

/** What the refresh reads from Projects (§6), passed in by `app.ts`. */
export interface MarketRatePorts {
  /**
   * The quote lines of each project's contract in force (its latest signed version, from a
   * vendor's quote), signed at or after `since`.
   */
  signedLines(since: Date): Promise<SignedLine[]>;
}

export interface MarketRateActor {
  userId: string;
  requestId?: string | undefined;
}

export interface RefreshSummary {
  refreshedAt: Date;
  trigger: 'nightly' | 'manual';
  contracts: number;
  bandsShown: number;
  bandsWithheld: number;
}

const rowOf = (band: MarketBand, at: Date) => ({
  cityKey: band.cityKey,
  cityName: band.cityName,
  workItemId: band.workItemId,
  unit: band.unit,
  contracts: band.contracts,
  vendors: band.vendors,
  status: band.status,
  withheldReason: band.withheldReason,
  p25Paise: band.p25Paise,
  p50Paise: band.p50Paise,
  p75Paise: band.p75Paise,
  refreshedAt: at,
});

export function createMarketRates(deps: {
  db: Db;
  clock: Clock;
  ports: MarketRatePorts;
  /** The privacy floor and refresh hour on the settings register (S3); shipped when not given. */
  settings?: SettingsReader | undefined;
  /** The settings page writes the floor there. */
  editor?: Pick<SettingsEditor, 'createAll' | 'since'> | undefined;
}) {
  const { db, clock, ports } = deps;
  const register = deps.settings ?? shippedSettings;
  const FLOOR_KEYS = [
    MARKET_MIN_CONTRACTS,
    MARKET_MIN_VENDORS,
    MARKET_MAX_VENDOR_SHARE,
    MARKET_LOOKBACK_DAYS,
  ];

  const audit = (
    tx: Tx,
    actor: MarketRateActor | null,
    action: string,
    before: unknown,
    after: unknown,
  ) =>
    writeAudit(
      tx,
      {
        actor: actor ? { type: 'staff', id: actor.userId } : { type: 'system' },
        action,
        aggregate: { type: 'market_rates', id: ROW_ID },
        ...(before === undefined ? {} : { before }),
        after,
        ...(actor?.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /** The floor in force on the register (the defaults until an admin changes it). */
  async function settings(): Promise<MarketRateSettings & { isDefault: boolean }> {
    const inForce = marketRateSettingsIn(register);
    const isDefault = deps.editor
      ? FLOOR_KEYS.every((key) => deps.editor!.since(key) === null)
      : (Object.keys(DEFAULT_MARKET_RATE_SETTINGS) as (keyof MarketRateSettings)[]).every(
          (k) => inForce[k] === DEFAULT_MARKET_RATE_SETTINGS[k],
        );
    return { ...inForce, isDefault };
  }

  async function run(): Promise<MarketRateRun | null> {
    const [row] = await db
      .select()
      .from(pricingMarketRateRuns)
      .where(eq(pricingMarketRateRuns.id, ROW_ID));
    return row ?? null;
  }

  /**
   * Takes the lease when no live one is held (and, for the nightly run, when today's refresh has
   * not happened); null when another runner holds it or there is nothing to do.
   */
  async function claim(now: Date, nightly: boolean): Promise<Date | null> {
    await db.insert(pricingMarketRateRuns).values({ id: ROW_ID }).onConflictDoNothing();
    const lease = new Date(now.getTime() + MARKET_RATES_LEASE_MS);
    const claimed = await db
      .update(pricingMarketRateRuns)
      .set({ leaseUntil: lease })
      .where(
        and(
          eq(pricingMarketRateRuns.id, ROW_ID),
          or(isNull(pricingMarketRateRuns.leaseUntil), lt(pricingMarketRateRuns.leaseUntil, now)),
          nightly
            ? or(
                isNull(pricingMarketRateRuns.refreshedOn),
                lt(pricingMarketRateRuns.refreshedOn, istDate(now)),
              )
            : undefined,
        ),
      )
      .returning({ id: pricingMarketRateRuns.id });
    return claimed.length > 0 ? lease : null;
  }

  const release = (lease: Date) =>
    db
      .update(pricingMarketRateRuns)
      .set({ leaseUntil: null })
      .where(
        and(eq(pricingMarketRateRuns.id, ROW_ID), eq(pricingMarketRateRuns.leaseUntil, lease)),
      );

  /** Computes the bands outside any transaction, then replaces them while the lease still holds. */
  /** `now` is the claim's time, so a run claimed before IST midnight records that day. */
  async function refresh(
    lease: Date,
    now: Date,
    trigger: 'nightly' | 'manual',
    actor: MarketRateActor | null,
  ): Promise<RefreshSummary> {
    let bands: MarketBand[];
    let applied: MarketRateSettings;
    let contracts: number;
    try {
      const { isDefault: _isDefault, ...current } = await settings();
      applied = current;
      const lines = await ports.signedLines(
        new Date(now.getTime() - current.lookbackDays * DAY_MS),
      );
      contracts = new Set(lines.map((l) => l.contractId)).size;
      bands = marketBands(lines, current);
    } catch (error) {
      await release(lease);
      throw error;
    }
    const summary: RefreshSummary = {
      refreshedAt: now,
      trigger,
      contracts,
      bandsShown: bands.filter((b) => b.status === 'shown').length,
      bandsWithheld: bands.filter((b) => b.status === 'withheld').length,
    };
    await writeBands(lease, now, trigger, actor, applied, bands, summary).catch(
      async (error: unknown) => {
        // A failed write must not leave the lease to block Ops' refresh for its whole length.
        if (!(error instanceof AppError && error.code === 'MARKET_RATES_LEASE_LOST')) {
          await release(lease);
        }
        throw error;
      },
    );
    return summary;
  }

  async function writeBands(
    lease: Date,
    now: Date,
    trigger: 'nightly' | 'manual',
    actor: MarketRateActor | null,
    applied: MarketRateSettings,
    bands: MarketBand[],
    summary: RefreshSummary,
  ): Promise<void> {
    await db.transaction(async (tx) => {
      // The lease is the fence: a runner whose lease ran out and was taken writes nothing.
      const [held] = await tx
        .select({ id: pricingMarketRateRuns.id })
        .from(pricingMarketRateRuns)
        .where(
          and(eq(pricingMarketRateRuns.id, ROW_ID), eq(pricingMarketRateRuns.leaseUntil, lease)),
        )
        .for('update');
      if (!held) {
        throw new AppError('MARKET_RATES_LEASE_LOST', 409, 'Another refresh took over; try again.');
      }
      await tx.delete(pricingMarketRates);
      for (let i = 0; i < bands.length; i += INSERT_BATCH) {
        await tx
          .insert(pricingMarketRates)
          .values(bands.slice(i, i + INSERT_BATCH).map((b) => rowOf(b, now)));
      }
      await tx
        .update(pricingMarketRateRuns)
        .set({
          leaseUntil: null,
          refreshedOn: istDate(now),
          refreshedAt: now,
          trigger,
          refreshedBy: actor?.userId ?? null,
          contracts: summary.contracts,
          bandsShown: summary.bandsShown,
          bandsWithheld: summary.bandsWithheld,
          settings: applied,
        })
        .where(eq(pricingMarketRateRuns.id, ROW_ID));
      // Counts only: no vendor, contract or rate goes into the audit row (K1).
      await audit(tx, actor, 'pricing.market_rates.refreshed', undefined, {
        trigger,
        contracts: summary.contracts,
        bandsShown: summary.bandsShown,
        bandsWithheld: summary.bandsWithheld,
        settings: applied,
      });
    });
  }

  /** K1: the shown bands for these work items in a city, for a vendor's quote builder. */
  async function shown(city: string, workItemIds: readonly string[]): Promise<MarketRateRow[]> {
    if (workItemIds.length === 0) return [];
    // Settings tightened since the last refresh apply at once, not at the next night (K2).
    const current = await settings();
    return db
      .select()
      .from(pricingMarketRates)
      .where(
        and(
          eq(pricingMarketRates.cityKey, cityKey(city)),
          inArray(pricingMarketRates.workItemId, [...workItemIds]),
          eq(pricingMarketRates.status, 'shown'),
          gte(pricingMarketRates.contracts, current.minContracts),
          gte(pricingMarketRates.vendors, current.minVendors),
        ),
      )
      .orderBy(asc(pricingMarketRates.workItemId), asc(pricingMarketRates.unit));
  }

  /** TP-02 (fair-price-band.md F1, F7): whether customers see bands, and from what sample. */
  function customerFloor(): { enabled: boolean; minContracts: number } {
    return {
      enabled: register.at(FAIR_PRICE_BAND_ENABLED),
      minContracts: register.at(FAIR_PRICE_BAND_MIN_CONTRACTS),
    };
  }

  return {
    settings,
    run,
    /** The service clock, for whether a lease is live. */
    now: () => clock.now(),

    /** The settings and their defaults (§4). */
    async settingsView() {
      return { settings: await settings(), defaults: DEFAULT_MARKET_RATE_SETTINGS };
    },

    /**
     * An admin saves the settings; the next refresh applies them (§3). They become values on the
     * register together, audited there (configuration.md S3); one equal to the register's row in
     * force is not written again.
     */
    async setSettings(input: MarketRateSettings, actor: SettingsActor) {
      const problems = marketRateSettingsProblems(input);
      if (problems.length > 0) {
        throw new AppError('MARKET_RATE_SETTINGS_INVALID', 422, problems.join(' '), { problems });
      }
      if (!deps.editor)
        throw new AppError('SETTINGS_UNAVAILABLE', 503, 'Settings cannot be saved.');
      await deps.editor.createAll(
        [
          { key: MARKET_MIN_CONTRACTS.key, value: input.minContracts },
          { key: MARKET_MIN_VENDORS.key, value: input.minVendors },
          { key: MARKET_MAX_VENDOR_SHARE.key, value: input.maxVendorShareBps },
          { key: MARKET_LOOKBACK_DAYS.key, value: input.lookbackDays },
        ],
        actor,
      );
      return settings();
    },

    /** The nightly refresh: from 02:00 IST, once per IST day; 0 when not due or another runs. */
    async refreshDue(): Promise<number> {
      const now = clock.now();
      if (istHour(now) < register.at(MARKET_REFRESH_HOUR)) return 0;
      const lease = await claim(now, true);
      if (!lease) return 0;
      await refresh(lease, now, 'nightly', null);
      return 1;
    },

    /** Ops ask for a refresh now (§4); refused while another refresh holds the lease. */
    async refreshNow(actor: MarketRateActor): Promise<RefreshSummary> {
      const now = clock.now();
      const lease = await claim(now, false);
      if (!lease) {
        throw new AppError('MARKET_RATES_REFRESHING', 409, 'A refresh is running; try again soon.');
      }
      return refresh(lease, now, 'manual', actor);
    },

    /** Every band, shown and withheld, with its sample (Ops, §4); one city's when it is given. */
    async bands(city?: string): Promise<MarketRateRow[]> {
      return db
        .select()
        .from(pricingMarketRates)
        .where(city === undefined ? undefined : eq(pricingMarketRates.cityKey, cityKey(city)))
        .orderBy(
          asc(pricingMarketRates.cityName),
          asc(pricingMarketRates.workItemId),
          asc(pricingMarketRates.unit),
        );
    },

    /** The cities with bands, and how many of each kind (Ops' city list). */
    async cities() {
      return db
        .select({
          cityKey: pricingMarketRates.cityKey,
          cityName: sql<string>`min(${pricingMarketRates.cityName})`,
          shown: sql<number>`count(*) filter (where ${pricingMarketRates.status} = 'shown')::int`,
          withheld: sql<number>`count(*) filter (where ${pricingMarketRates.status} = 'withheld')::int`,
        })
        .from(pricingMarketRates)
        .groupBy(pricingMarketRates.cityKey)
        .orderBy(asc(pricingMarketRates.cityKey));
    },

    shown,

    customerFloor,

    /**
     * F1–F3: what a customer sees beside their quotes in a city: the shown bands with the
     * customer's floor met, rounded with the sample as floors, and each quote's position.
     * Nothing at all while the switch is off (F7).
     */
    async forCustomer(
      city: string,
      quotes: readonly QuoteLines[],
    ): Promise<{
      enabled: boolean;
      lookbackDays: number;
      refreshedAt: Date | null;
      bands: PublicBand[];
      positions: QuotePosition[];
    }> {
      const floor = customerFloor();
      const lookbackDays = register.at(MARKET_LOOKBACK_DAYS);
      if (!floor.enabled) {
        return { enabled: false, lookbackDays, refreshedAt: null, bands: [], positions: [] };
      }
      const ids = [...new Set(quotes.flatMap((q) => q.lines.map((l) => l.workItemId)))];
      const [rows, last] = await Promise.all([shown(city, ids), run()]);
      const bands = rows.flatMap((b) =>
        b.p25Paise === null || b.p50Paise === null || b.p75Paise === null
          ? []
          : shownToCustomers(b, floor.minContracts)
            ? [
                publicBand({
                  ...b,
                  p25Paise: b.p25Paise,
                  p50Paise: b.p50Paise,
                  p75Paise: b.p75Paise,
                }),
              ]
            : [],
      );
      return {
        enabled: true,
        lookbackDays,
        refreshedAt: last?.refreshedAt ?? null,
        bands,
        positions: quotePositions(quotes, bands),
      };
    },
  };
}

export type MarketRates = ReturnType<typeof createMarketRates>;
