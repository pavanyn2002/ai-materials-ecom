// Migration 0101 against Postgres (docs/design/configuration.md S3; ADR-0019): the backfill of the
// programme's history and each referral's terms, and the previous release working against the new
// schema both ways during a rolling update or after an image rollback. What this release saves on
// the register is written through to the folded tables, so the previous release reads and rewards
// it; what the previous release saves there reaches the register, only the values it changed. The
// temporary triggers, and so this file's later parts, go with the next release.
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { DEFAULT_EDITION, partOn } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.execute(sql`truncate logistics_vehicle_bands`);
});

const MIGRATION = readFileSync(
  new URL('../migrations/0101_growth_programme.sql', import.meta.url),
  'utf8',
);
const statement = (starts: string) =>
  MIGRATION.split('--> statement-breakpoint')
    .map((s) => s.trim())
    .find((s) => s.split('\n').some((line) => line.startsWith(starts)))!;

const PROGRAMME_KEYS = [
  'growth.referrals.customer_reward_paise',
  'growth.referrals.customer_min_order_paise',
  'growth.referrals.vendor_reward_paise',
  'growth.referrals.vendor_min_order_paise',
  'growth.referrals.trade_points',
  'growth.points.earned_per_hundred',
  'growth.points.value_paise',
  'growth.points.expiry_months',
  'growth.points.min_redeem',
];
const DEFAULTS = [25_000, 200_000, 100_000, 500_000, 250, 1, 100, 12, 100];

type Ref = { key: string; rowId: string | null; value: number };
const referral = async (id: string) =>
  (
    await h.service.db.execute<{ setting_refs: Ref[]; settings_version: number }>(
      sql`select setting_refs, settings_version from growth_referrals where id = ${id}`,
    )
  ).rows[0]!;

/** A referral as the previous release inserts it: without `setting_refs`. */
async function previousClaim(id: string, settingsVersion: number, referred: string) {
  await h.service.db.execute(sql`insert into growth_referral_codes
    (id, code, owner_kind, owner_user_id, owner_org_id, created_at)
    values ('rfc_compat', 'ABCDEFGH', 'customer', 'usr_referrer', null, now())
    on conflict do nothing`);
  await h.service.db.execute(sql`insert into growth_referrals
    (id, code_id, kind, referrer_user_id, referred_user_id, status, settings_version, version, created_at, updated_at)
    values (${id}, 'rfc_compat', 'customer', 'usr_referrer', ${referred}, 'attributed', ${settingsVersion}, 1, now(), now())`);
}

/** A referral as this release inserts it: its terms read from the register. */
async function claim(id: string, referred: string) {
  const refs = await h.deps.settings.refsIn(
    h.service.db,
    PROGRAMME_KEYS.map((key) => h.deps.settings.definitions().find((d) => d.key === key)!),
  );
  await h.service.db.execute(sql`insert into growth_referral_codes
    (id, code, owner_kind, owner_user_id, owner_org_id, created_at)
    values ('rfc_compat', 'ABCDEFGH', 'customer', 'usr_referrer', null, now())
    on conflict do nothing`);
  await h.service.db.execute(sql`insert into growth_referrals
    (id, code_id, kind, referrer_user_id, referred_user_id, status, setting_refs, version, created_at, updated_at)
    values (${id}, 'rfc_compat', 'customer', 'usr_referrer', ${referred}, 'attributed', ${JSON.stringify(refs)}::jsonb, 1, now(), now())`);
}

/** The latest active register row of a key. */
const registerRow = async (key: string) =>
  (
    await h.service.db.execute<{ id: string; value: unknown; note: string | null }>(
      sql`select id, value, note from config_values where key = ${key} and status = 'active'
        order by valid_from desc limit 1`,
    )
  ).rows[0];
const rowsOf = async (key: string) =>
  Number(
    (
      await h.service.db.execute<{ n: string }>(
        sql`select count(*) as n from config_values where key = ${key} and status = 'active'`,
      )
    ).rows[0]!.n,
  );

const GROWTH_OPS = { id: 'usr_growth_ops', permissions: ['growth:manage' as const] };
const PRICING_OPS = { id: 'usr_pricing_ops', permissions: ['pricing:manage' as const] };

describe('the backfill', () => {
  it('copies every saved version, and gives each referral the terms it pinned', async () => {
    const db = h.service.db;
    await db.execute(sql`alter table growth_settings disable trigger growth_settings_fold_copy`);
    await db.execute(sql`alter table growth_referrals disable trigger growth_referrals_compat`);
    try {
      await db.execute(sql`truncate config_values`);
      await db.execute(sql`insert into growth_settings values
        (1, 30000, 200000, 100000, 500000, 250, 1, 100, 12, 100, 'usr_a', '2026-09-01T00:00:00Z'),
        (2, 40000, 200000, 100000, 500000, 300, 2, 100, 12, 100, 'usr_b', '2026-09-01T00:00:00Z')`);
      await previousClaim('rfl_0000000000000000000000000A', 2, 'usr_one');
      await db.execute(sql.raw(statement('INSERT INTO config_values')));
      await db.execute(sql.raw(statement('UPDATE growth_referrals')));
    } finally {
      await db.execute(sql`alter table growth_settings enable trigger growth_settings_fold_copy`);
      await db.execute(sql`alter table growth_referrals enable trigger growth_referrals_compat`);
    }
    const rows = await db.execute<{ id: string; valid_from: Date }>(
      sql`select id, valid_from from config_values order by id`,
    );
    expect(rows.rows).toHaveLength(18);
    // Two versions saved in the same millisecond start a millisecond apart.
    expect(new Date(rows.rows[9]!.valid_from).toISOString()).toBe('2026-09-01T00:00:00.001Z');
    const { setting_refs: refs } = await referral('rfl_0000000000000000000000000A');
    expect(refs).toEqual(
      PROGRAMME_KEYS.map((key, i) => ({
        key,
        rowId: `cfv_0000000000000000GS0000020${i + 1}`,
        value: [40_000, 200_000, 100_000, 500_000, 300, 2, 100, 12, 100][i],
      })),
    );
  });
});

describe('the previous release reading what this release saves (write-through)', () => {
  it('rewards a claim of either release at the terms it was made under', async () => {
    // Before anything is saved: the shipped defaults, version 0 for the previous release.
    await previousClaim('rfl_0000000000000000000000000B', 0, 'usr_two');
    expect(await referral('rfl_0000000000000000000000000B')).toEqual({
      setting_refs: PROGRAMME_KEYS.map((key, i) => ({ key, rowId: null, value: DEFAULTS[i] })),
      settings_version: 0,
    });
    // This release's page saves the programme: growth_settings gains the version holding it.
    await h.deps.settings.createAll(
      [{ key: 'growth.referrals.customer_reward_paise', value: 30_000 }],
      GROWTH_OPS,
    );
    const versions = await h.service.db.execute<{ version: number; customer_reward_paise: string }>(
      sql`select version, customer_reward_paise from growth_settings order by version`,
    );
    expect(versions.rows).toEqual([{ version: 1, customer_reward_paise: '30000' }]);
    // A claim of this release points the previous release's reward at that version.
    await claim('rfl_0000000000000000000000000C', 'usr_three');
    const mine = await referral('rfl_0000000000000000000000000C');
    expect(mine.settings_version).toBe(1);
    expect(mine.setting_refs.map((r) => r.value)).toEqual([30_000, ...DEFAULTS.slice(1)]);
    // And a claim of the previous release keeps the register's terms too.
    await previousClaim('rfl_0000000000000000000000000D', 1, 'usr_four');
    const theirs = await referral('rfl_0000000000000000000000000D');
    expect(theirs.settings_version).toBe(1);
    expect(theirs.setting_refs[0]).toEqual({
      key: 'growth.referrals.customer_reward_paise',
      rowId: (await registerRow('growth.referrals.customer_reward_paise'))!.id,
      value: 30_000,
    });
    // Nothing came back from the write-through: one row for the one value saved.
    expect(await rowsOf('growth.referrals.customer_reward_paise')).toBe(1);
  });

  it('writes the single-row tables whole, as the previous release reads them', async () => {
    await h.deps.settings.createAll(
      [
        { key: 'pricing.market_rates.min_contracts', value: 20 },
        { key: 'pricing.market_rates.min_vendors', value: 5 },
      ],
      PRICING_OPS,
    );
    const floor = await h.service.db.execute(sql`select min_contracts, min_vendors,
      max_vendor_share_bps, lookback_days, updated_by from pricing_market_rate_settings`);
    expect(floor.rows).toEqual([
      {
        min_contracts: 20,
        min_vendors: 5,
        max_vendor_share_bps: 5000,
        lookback_days: 730,
        updated_by: 'usr_pricing_ops',
      },
    ]);
    // Milestone plans' settings are Projects': registered where the default edition has it.
    if (!partOn(DEFAULT_EDITION, 'projects')) return;
    await h.deps.settings.createAll([{ key: 'projects.plans.max_milestones', value: 10 }], {
      id: 'usr_plans',
      permissions: ['projects:plans:configure'],
    });
    const plan = await h.service.db.execute(sql`select min_milestone_bps, handover_min_bps,
      min_milestones, max_milestones from project_plan_settings`);
    expect(plan.rows).toEqual([
      { min_milestone_bps: 500, handover_min_bps: 1000, min_milestones: 2, max_milestones: 10 },
    ]);
  });
});

describe('the register taking what the previous release saves (copy)', () => {
  it('copies only what a programme save changed, refusing an absurd amount', async () => {
    await h.deps.settings.createAll(
      [{ key: 'growth.referrals.customer_reward_paise', value: 30_000 }],
      GROWTH_OPS,
    );
    const before = await registerRow('growth.referrals.customer_reward_paise');
    // The previous release's page saves version 2 from version 1, changing only the minimum points.
    await h.service.db.execute(sql`insert into growth_settings values
      (2, 30000, 200000, 100000, 500000, 250, 1, 100, 12, 150, 'usr_old', now())`);
    expect(await registerRow('growth.points.min_redeem')).toMatchObject({
      value: 150,
      note: 'Saved by the previous release as growth_settings version 2, by usr_old.',
    });
    expect(await registerRow('growth.referrals.customer_reward_paise')).toEqual(before);
    // Nothing written back: version 2 stays the latest, and a claim points at it.
    const versions = await h.service.db.execute<{ version: number }>(
      sql`select version from growth_settings order by version`,
    );
    expect(versions.rows.map((r) => r.version)).toEqual([1, 2]);
    await claim('rfl_0000000000000000000000000E', 'usr_five');
    expect((await referral('rfl_0000000000000000000000000E')).settings_version).toBe(2);
    await expect(
      h.service.db.execute(sql`insert into growth_settings values
        (3, 99999999999, 200000, 100000, 500000, 250, 1, 100, 12, 150, 'usr_old', now())`),
    ).rejects.toThrow();
  });

  it('copies only the columns an update of a single-row table changed', async () => {
    // This release raises the privacy floor's vendors; the write-through keeps the table in step.
    await h.deps.settings.createAll(
      [{ key: 'pricing.market_rates.min_vendors', value: 5 }],
      PRICING_OPS,
    );
    const vendors = await registerRow('pricing.market_rates.min_vendors');
    // The previous release's page, opened since, saves the look-back with its full upsert.
    await h.service.db.execute(sql`insert into pricing_market_rate_settings
      (id, min_contracts, min_vendors, max_vendor_share_bps, lookback_days, updated_by, updated_at)
      values ('default', 10, 5, 5000, 365, 'usr_old', now())
      on conflict (id) do update set min_contracts = excluded.min_contracts,
        min_vendors = excluded.min_vendors, max_vendor_share_bps = excluded.max_vendor_share_bps,
        lookback_days = excluded.lookback_days, updated_by = excluded.updated_by,
        updated_at = excluded.updated_at`);
    expect((await registerRow('pricing.market_rates.lookback_days'))?.value).toBe(365);
    expect(await registerRow('pricing.market_rates.min_vendors')).toEqual(vendors);
    expect(await rowsOf('pricing.market_rates.min_contracts')).toBe(0);
  });

  it('copies a first row against the register, and the plan rules and vehicle bands', async () => {
    await h.service.db.execute(sql`insert into project_plan_settings
      (id, min_milestone_bps, handover_min_bps, min_milestones, max_milestones, updated_by, updated_at)
      values ('default', 600, 1000, 2, 12, 'usr_old', now())
      on conflict (id) do update set min_milestone_bps = excluded.min_milestone_bps,
        handover_min_bps = excluded.handover_min_bps, min_milestones = excluded.min_milestones,
        max_milestones = excluded.max_milestones`);
    expect((await registerRow('projects.plans.min_milestone_bps'))?.value).toBe(600);
    expect(await rowsOf('projects.plans.max_milestones')).toBe(0);
    await h.service.db.execute(sql`insert into logistics_vehicle_bands
      (id, two_wheeler_max_grams, three_wheeler_max_grams, updated_by, updated_at)
      values ('default', 15000, 500000, 'usr_old', now())`);
    await h.service.db.execute(
      sql`update logistics_vehicle_bands set three_wheeler_max_grams = 450000 where id = 'default'`,
    );
    expect((await registerRow('logistics.vehicles.two_wheeler_max_grams'))?.value).toBe(15000);
    expect((await registerRow('logistics.vehicles.three_wheeler_max_grams'))?.value).toBe(450000);
  });
});
