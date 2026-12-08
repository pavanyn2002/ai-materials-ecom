// Sub-merchants (payments-ledger.md §3, §6, §11): a payee's linked account at the aggregator.
// KYC and bank details go to the aggregator; the PAN is kept sealed for the 194-O return and the
// request only as a keyed hash (SVC-13). A party has one open sub-merchant: Vendor Network marks
// it outdated when the party's details change, then replaces it (SVC-17).
// Providers from the console (adaptability.md §8, R3-33): a party has one open account per
// aggregator instance. The environment's aggregator's (`provider_instance` null) is the one Vendor
// Network reads and the one the returns' details come from; while other instances are in force,
// onboarding, its replay and a replacement open (or replace) the party's account at each of them
// with the same details, since the details are at hand only then (KYC and bank details are never
// kept here). Money taken on an instance is paid out to the party's account there.
import { SubmerchantActivatedV1 } from '@platform/contracts';
import { createSealer, keyedHash } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Selected } from '@platform/kernel/providers';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { payouts, subMerchants } from '../db/schema';
import { ParkedEventError } from '../holds/refunds';
import { audit, isUniqueViolation, type Actor } from '../holds/shared';
import { kindProviders, type KindProviders } from '../provider-instances';
import {
  ProviderUnavailableError,
  type PaymentProvider,
  type ProviderEvent,
  type SubMerchantKyc,
} from '../providers/types';
import type { GstClassification } from './breakdown';

export type SubMerchant = typeof subMerchants.$inferSelect;
export type OnboardInput = SubMerchantKyc & { gstClassification: GstClassification };

/** Payments' data key and hash key (PAYMENTS_DATA_KEY, PAYMENTS_HMAC_KEY), base64. */
export interface PaymentsKeys {
  dataKey: string;
  hmacKey: string;
}

type Updated = Extract<ProviderEvent, { type: 'submerchant.updated' }>;
type Reader = Db | Tx;

/** JSON with object keys sorted, so the same request always hashes the same. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );
}

/**
 * The party's open sub-merchant at the environment's aggregator: the one Vendor Network reads, the
 * one the returns' PAN and GSTIN come from, and the one money taken there is paid to.
 */
export const openSubMerchant = (partyRef: string) =>
  and(
    eq(subMerchants.partyRef, partyRef),
    isNull(subMerchants.closedAt),
    isNull(subMerchants.providerInstance),
  );

/** The party's open sub-merchant at an aggregator instance (null: the environment's). */
export const openSubMerchantOn = (partyRef: string, instance: string | null | undefined) =>
  instance
    ? and(
        eq(subMerchants.partyRef, partyRef),
        isNull(subMerchants.closedAt),
        eq(subMerchants.providerInstance, instance),
      )
    : openSubMerchant(partyRef);

/** Why nothing may be paid to the party now, as an error; null when it can be paid. */
export function unpayable(row: SubMerchant | undefined): AppError | null {
  if (row?.outdatedAt) {
    return new AppError(
      'SUBMERCHANT_OUTDATED',
      409,
      "The payee's details changed; it is paid once its new account replaces the old.",
    );
  }
  if (!row || row.status !== 'activated') {
    return new AppError('SUBMERCHANT_NOT_ACTIVE', 409, 'The payee cannot receive payouts yet.');
  }
  return null;
}

/** Refuses a payee that cannot be paid now (SUBMERCHANT_OUTDATED, SUBMERCHANT_NOT_ACTIVE). */
export function assertPayable(row: SubMerchant | undefined): asserts row is SubMerchant {
  const refusal = unpayable(row);
  if (refusal) throw refusal;
}

const unavailable = () =>
  new AppError('PROVIDER_UNAVAILABLE', 503, 'The payment provider is unavailable.');

export function createSubMerchantService(deps: {
  db: Db;
  clock: Clock;
  provider: PaymentProvider;
  /** The aggregator's instances (adaptability.md §8); unset: the environment's alone. */
  providers?: KindProviders<PaymentProvider> | undefined;
  keys: PaymentsKeys;
  /**
   * A demo or a local stack on the mock aggregator (config's MOCK_AUTO_CONFIRM): the mock has
   * no KYC desk and sends no `submerchant.updated`, so an account would wait for ever. With this an
   * account at the mock is activated as soon as it is opened, as that webhook would.
   */
  mockAutoConfirm?: boolean | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, clock, provider, keys } = deps;
  const providers = deps.providers ?? kindProviders('payments', provider, (p) => p.name);
  const sealer = createSealer(keys.dataKey);
  /** Keyed: the request holds the bank account number, which a plain hash would give away. */
  const requestHash = (input: OnboardInput) => keyedHash(keys.hmacKey, canonical(input));

  async function findOpen(
    partyRef: string,
    tx: Reader = db,
    instance: string | null = null,
  ): Promise<SubMerchant | undefined> {
    const [row] = await tx.select().from(subMerchants).where(openSubMerchantOn(partyRef, instance));
    return row;
  }

  /** A party onboards once; the same request again returns the account, a different one 409. */
  async function existing(partyRef: string, hash: string): Promise<SubMerchant | null> {
    const row = await findOpen(partyRef);
    if (row && row.requestHash !== hash) {
      throw new AppError(
        'SUBMERCHANT_EXISTS',
        409,
        'This party is already onboarded with different details.',
      );
    }
    return row ?? null;
  }

  /** Opens the account at an aggregator; its outages become a 503 the caller retries. */
  async function openAccount(
    input: OnboardInput,
    key?: string,
    at: PaymentProvider = provider,
  ): Promise<string> {
    const { gstClassification: _classification, ...kyc } = input;
    try {
      return (await at.onboardSubMerchant(kyc, key)).providerAccountRef;
    } catch (error) {
      if (!(error instanceof ProviderUnavailableError)) throw error;
      throw unavailable();
    }
  }

  /** The new row: the PAN sealed, its last four and the bank's last four kept for display. */
  function rowFor(
    input: OnboardInput,
    providerAccountRef: string,
    hash: string,
    actor: Actor,
    at: Selected<PaymentProvider> = { instance: null, provider },
  ) {
    const now = clock.now();
    return {
      id: newId('smr'),
      partyRef: input.partyRef,
      partyKind: input.partyKind,
      provider: at.provider.name,
      providerInstance: at.instance,
      providerAccountRef,
      status: 'created' as const,
      bankLast4: input.bank.accountNumber.slice(-4),
      gstClassification: input.gstClassification,
      gstin: input.gstin ?? null,
      panEnc: sealer.seal(input.pan),
      panLast4: input.pan.slice(-4),
      requestHash: hash,
      createdBy: actor.ref,
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Marks the party's open sub-merchants outdated, at every aggregator (idempotent); returns the
   * environment's aggregator's, undefined when the party has none there.
   */
  async function outdate(tx: Tx, partyRef: string, actor: Actor) {
    const rows = await tx
      .select()
      .from(subMerchants)
      .where(and(eq(subMerchants.partyRef, partyRef), isNull(subMerchants.closedAt)))
      .for('update');
    const main = rows.find((r) => r.providerInstance === null);
    const fresh = rows.filter((r) => !r.outdatedAt);
    if (fresh.length === 0) return main;
    const now = clock.now();
    const updated = await tx
      .update(subMerchants)
      .set({ outdatedAt: now, updatedAt: now })
      .where(
        inArray(
          subMerchants.id,
          fresh.map((r) => r.id),
        ),
      )
      .returning();
    // Its pending payouts wait for the new account; Finance sees why on each.
    const refusal = unpayable(updated[0]);
    await tx
      .update(payouts)
      .set({ lastError: `${refusal?.code}: ${refusal?.message}`, updatedAt: now })
      .where(and(eq(payouts.payeeRef, partyRef), eq(payouts.status, 'pending')));
    for (const row of fresh) {
      await audit(
        tx,
        actor,
        'submerchant.outdated',
        { type: 'sub_merchant', id: row.id },
        row.providerInstance ? { partyRef, providerInstance: row.providerInstance } : { partyRef },
        clock,
      );
    }
    return updated.find((r) => r.providerInstance === null) ?? main;
  }

  /**
   * The replacement's aggregator key: the party's next account number at that aggregator and the
   * request's hash, so a retried replacement reuses the account it opened and a changed request
   * opens another.
   */
  async function replacementKey(
    partyRef: string,
    hash: string,
    instance: string | null = null,
  ): Promise<string> {
    const [row] = await db
      .select({ n: count() })
      .from(subMerchants)
      .where(
        and(
          eq(subMerchants.partyRef, partyRef),
          instance
            ? eq(subMerchants.providerInstance, instance)
            : isNull(subMerchants.providerInstance),
        ),
      );
    return `${partyRef}.${(row?.n ?? 0) + 1}.${hash.slice(0, 12)}`;
  }

  /**
   * §8: the party's account at one aggregator instance brought in line with these details: kept
   * (and no longer outdated) when it has them, replaced when it has others, opened when it has
   * none.
   */
  async function syncAt(
    input: OnboardInput,
    hash: string,
    actor: Actor,
    at: Selected<PaymentProvider> & { instance: string },
  ): Promise<void> {
    const current = await findOpen(input.partyRef, db, at.instance);
    if (current?.requestHash === hash) {
      if (!current.outdatedAt) return;
      await db.transaction(async (tx) => {
        await tx
          .update(subMerchants)
          .set({ outdatedAt: null, updatedAt: clock.now() })
          .where(eq(subMerchants.id, current.id));
        await audit(
          tx,
          actor,
          'submerchant.kept',
          { type: 'sub_merchant', id: current.id },
          { partyRef: current.partyRef, providerInstance: at.instance },
          clock,
        );
      });
      return;
    }
    if (current) await at.provider.closeSubMerchant(current.providerAccountRef);
    const key = current ? await replacementKey(input.partyRef, hash, at.instance) : undefined;
    const providerAccountRef = await openAccount(input, key, at.provider);
    await db.transaction(async (tx) => {
      const values = rowFor(input, providerAccountRef, hash, actor, at);
      if (current) {
        const [old] = await tx
          .select()
          .from(subMerchants)
          .where(eq(subMerchants.id, current.id))
          .for('update');
        // Another replacement finished first.
        if (!old || old.closedAt) return;
        const now = clock.now();
        await tx
          .update(subMerchants)
          .set({ closedAt: now, replacedBy: values.id, updatedAt: now })
          .where(eq(subMerchants.id, current.id));
      }
      const [row] = await tx.insert(subMerchants).values(values).onConflictDoNothing().returning();
      if (!row) return;
      await audit(
        tx,
        actor,
        current ? 'submerchant.replaced' : 'submerchant.onboarded',
        { type: 'sub_merchant', id: row.id },
        {
          partyRef: row.partyRef,
          providerInstance: at.instance,
          ...(current ? { replaces: current.id } : {}),
          gstClassification: row.gstClassification,
          bankLast4: row.bankLast4,
        },
        clock,
      );
    });
  }

  /**
   * The party's accounts at every other aggregator instance in force, with the details at hand.
   * Best effort: an instance that cannot do it now is logged (never the details), and its
   * readiness shows the party missing until the party's details come through again.
   */
  async function extend(input: OnboardInput, hash: string, actor: Actor): Promise<void> {
    for (const at of providers.inForce()) {
      if (at.instance === null) continue;
      try {
        await syncAt(input, hash, actor, { instance: at.instance, provider: at.provider });
      } catch (error) {
        const code = error instanceof AppError ? error.code : 'FAILED';
        if (deps.logger) {
          deps.logger.warn(
            { partyRef: input.partyRef, instance: at.instance, code },
            'linked account not opened at an aggregator instance',
          );
        }
      }
    }
  }

  /** The account at the environment's aggregator, as before instances existed. */
  async function onboardHere(
    input: OnboardInput,
    hash: string,
    actor: Actor,
  ): Promise<SubMerchant> {
    const replay = await existing(input.partyRef, hash);
    if (replay) return replay;

    const providerAccountRef = await openAccount(input);
    try {
      return await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(subMerchants)
          .values(rowFor(input, providerAccountRef, hash, actor))
          .returning();
        const created = row as SubMerchant;
        await audit(
          tx,
          actor,
          'submerchant.onboarded',
          { type: 'sub_merchant', id: created.id },
          {
            partyRef: created.partyRef,
            gstClassification: created.gstClassification,
            bankLast4: created.bankLast4,
          },
          clock,
        );
        return created;
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const winner = await existing(input.partyRef, hash);
      if (!winner) throw error;
      return winner;
    }
  }

  /** The replacement at the environment's aggregator, as before instances existed. */
  async function replaceHere(input: OnboardInput, actor: Actor): Promise<SubMerchant> {
    const hash = requestHash(input);
    const current = await findOpen(input.partyRef);
    if (!current) return onboardHere(input, hash, actor);
    if (current.requestHash === hash) {
      if (!current.outdatedAt) return current;
      return db.transaction(async (tx) => {
        const [kept] = await tx
          .update(subMerchants)
          .set({ outdatedAt: null, updatedAt: clock.now() })
          .where(eq(subMerchants.id, current.id))
          .returning();
        await audit(
          tx,
          actor,
          'submerchant.kept',
          { type: 'sub_merchant', id: current.id },
          { partyRef: current.partyRef },
          clock,
        );
        return kept as SubMerchant;
      });
    }
    // Committed first: nothing is paid to the old account from here on, whatever fails next.
    await db.transaction((tx) => outdate(tx, input.partyRef, actor));
    try {
      await provider.closeSubMerchant(current.providerAccountRef);
    } catch (error) {
      if (!(error instanceof ProviderUnavailableError)) throw error;
      throw unavailable();
    }
    const providerAccountRef = await openAccount(input, await replacementKey(input.partyRef, hash));
    return db.transaction(async (tx) => {
      const [old] = await tx
        .select()
        .from(subMerchants)
        .where(eq(subMerchants.id, current.id))
        .for('update');
      if (old?.closedAt) {
        // Another replacement finished first: the same request returns its account.
        const winner = await findOpen(input.partyRef, tx);
        if (winner?.requestHash === hash) return winner;
        throw new AppError('CONFLICT', 409, 'The sub-merchant was replaced meanwhile.');
      }
      const now = clock.now();
      const values = rowFor(input, providerAccountRef, hash, actor);
      await tx
        .update(subMerchants)
        .set({ closedAt: now, replacedBy: values.id, updatedAt: now })
        .where(eq(subMerchants.id, current.id));
      const [row] = await tx.insert(subMerchants).values(values).returning();
      const created = row as SubMerchant;
      await audit(
        tx,
        actor,
        'submerchant.replaced',
        { type: 'sub_merchant', id: created.id },
        {
          partyRef: created.partyRef,
          replaces: current.id,
          gstClassification: created.gstClassification,
          bankLast4: created.bankLast4,
        },
        clock,
      );
      return created;
    });
  }

  /** The mock aggregator's answer to a new account where a demo asks for it: activated at once. */
  async function activatedAtMock(row: SubMerchant): Promise<SubMerchant> {
    const waits = row.status === 'created' && !row.providerInstance && !row.closedAt;
    if (!deps.mockAutoConfirm || provider.name !== 'mock' || !waits) return row;
    await db.transaction((tx) =>
      service.onUpdated(tx, {
        type: 'submerchant.updated',
        providerAccountRef: row.providerAccountRef,
        status: 'activated',
      }),
    );
    return (await findOpen(row.partyRef)) ?? row;
  }

  const service = {
    /**
     * A party onboards once; the same request again returns the account, a different one 409.
     * Either way the party gets its accounts at the other aggregator instances in force (§8).
     */
    async onboard(input: OnboardInput, actor: Actor): Promise<SubMerchant> {
      const hash = requestHash(input);
      const row = await onboardHere(input, hash, actor);
      await extend(input, hash, actor);
      return activatedAtMock(row);
    },

    /** The party's open sub-merchant. */
    async get(partyRef: string): Promise<SubMerchant> {
      const row = await findOpen(partyRef);
      if (!row) throw new AppError('NOT_FOUND', 404, 'Sub-merchant not found.');
      return row;
    },

    /**
     * Vendor Network: the party's legal name, business type, PAN or GST details changed. Nothing
     * new is paid to its account until it is replaced; held money and pending payouts wait.
     */
    async markOutdated(partyRef: string, actor: Actor): Promise<SubMerchant> {
      const row = await db.transaction((tx) => outdate(tx, partyRef, actor));
      if (!row) throw new AppError('NOT_FOUND', 404, 'Sub-merchant not found.');
      return row;
    },

    /**
     * Replaces the party's sub-merchant with new KYC: the old account is marked outdated, closed
     * at the aggregator, and a new one opened; the old one is never paid again. The same details
     * as the open account keep it. With no open account this onboards. The party's accounts at
     * the other aggregator instances in force follow (§8).
     */
    async replace(input: OnboardInput, actor: Actor): Promise<SubMerchant> {
      const row = await replaceHere(input, actor);
      await extend(input, requestHash(input), actor);
      return activatedAtMock(row);
    },

    /** The 194-O return's PAN, opened for Finance's report only. */
    openPan: (panEnc: string) => sealer.open(panEnc),

    /** Webhook: the aggregator finished KYC, asked for more, or suspended the account. */
    async onUpdated(tx: Tx, event: Updated): Promise<void> {
      const [row] = await tx
        .select()
        .from(subMerchants)
        .where(eq(subMerchants.providerAccountRef, event.providerAccountRef))
        .for('update');
      if (!row) throw new ParkedEventError(`No sub-merchant for ${event.providerAccountRef} yet.`);
      if (row.status === event.status) return;
      const activating = event.status === 'activated' && !row.activatedAt;
      await tx
        .update(subMerchants)
        .set({
          status: event.status,
          updatedAt: clock.now(),
          ...(activating ? { activatedAt: clock.now() } : {}),
        })
        .where(eq(subMerchants.id, row.id));
      // A closed account is history: its activation tells no one the party can be paid. Vendor
      // Network follows the environment's aggregator's account; an instance's is its readiness's.
      if (!activating || row.closedAt || row.providerInstance) return;
      await enqueueEvent(
        tx,
        SubmerchantActivatedV1,
        { data: { partyRef: row.partyRef, partyKind: row.partyKind }, producer: 'payments' },
        clock,
      );
    },
  };
  return service;
}

export type SubMerchantService = ReturnType<typeof createSubMerchantService>;
