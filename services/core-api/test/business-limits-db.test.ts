// Business limits at the database (adaptability.md §7, D-ADAPT-13, R3-31): the console takes a value
// past each old CHECK bound, the database accepts it, and the database still refuses one past the
// new safety ceiling. Each constraint is probed as migrated: copied by its definition onto an
// empty, unconstrained copy of its table, so a row carries only the columns the bound reads (a
// null elsewhere passes a CHECK). One flow goes end to end: a cart line past the old 100,000.
import type { Permission } from '@platform/authz';
import { DEFAULT_EDITION } from '@platform/kernel';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '../src/app';
import { commerceCartLines } from '../src/modules/commerce';
import { editPermission, type SettingDefinition } from '../src/modules/settings';
import { SELLER } from './commerce-fixtures';
import { LIMIT_CASES, pastCeiling, pastOld, type LimitCase } from './business-limits-cases';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
/**
 * A clean database for the tests that write. The probes do not (each rolls its transaction back),
 * so they skip it: a reset per probe made this the slowest file, its hooks timing out under load.
 */
function resetBeforeEach() {
  beforeEach(async () => {
    await h.reset();
    m.reset();
  });
}

const byKey = new Map<string, SettingDefinition>(SETTING_DEFINITIONS.map((d) => [d.key, d]));
const permissions = [
  ...new Set<Permission>([
    'config:manage',
    'config:activate',
    'config:tax:manage',
    ...SETTING_DEFINITIONS.map((d) => editPermission(d)),
  ]),
];
const author = { id: 'usr_limits_author', permissions };
const second = { id: 'usr_limits_second', permissions };

/** A value in force for `setting`, as the console sets it: dated keys from tomorrow. */
async function draft(setting: SettingDefinition, value: number) {
  const validFrom =
    setting.timing === 'dated' ? new Date(h.clock.now().getTime() + 86_400_000) : undefined;
  return h.deps.settings.create(setting.key, { value, validFrom }, author);
}

/** Whether the constraint, as migrated, takes the row `c.probe(n)`; refusals are check violations. */
async function accepts(c: LimitCase, n: number): Promise<boolean> {
  const row = c.probe(n);
  const columns = Object.keys(row);
  try {
    await h.service.db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ def: string }>(sql`
        select pg_get_constraintdef(k.oid) as def
        from pg_constraint k join pg_class r on r.oid = k.conrelid
        where k.conname = ${c.constraint} and r.relname = ${c.table}
          and pg_table_is_visible(r.oid)`);
      expect(rows, `${c.constraint} on ${c.table}`).toHaveLength(1);
      // Test-owned identifiers and expressions only (business-limits-cases.ts).
      await tx.execute(
        sql.raw(
          `create temp table limit_probe on commit drop as select * from "${c.table}" with no data`,
        ),
      );
      await tx.execute(sql.raw(`alter table limit_probe add constraint probe_ck ${rows[0]!.def}`));
      await tx.execute(
        sql.raw(
          `insert into limit_probe (${columns.map((k) => `"${k}"`).join(', ')}) values (${columns
            .map((k) => row[k])
            .join(', ')})`,
        ),
      );
      throw new Rollback();
    });
  } catch (error) {
    if (error instanceof Rollback) return true;
    const code = (error as { cause?: { code?: string }; code?: string }).cause?.code;
    if (code === '23514' || (error as { code?: string }).code === '23514') return false;
    throw error;
  }
  return true;
}

class Rollback extends Error {}

describe('business limits at the database (R3-31)', () => {
  it.each(LIMIT_CASES.map((c) => [`${c.constraint} for ${c.key}`, c] as const))(
    '%s: past the old bound accepted, past the ceiling refused',
    async (_, c) => {
      expect(await accepts(c, c.shipped)).toBe(true);
      expect(await accepts(c, pastOld(c))).toBe(true);
      expect(await accepts(c, c.ceiling)).toBe(true);
      expect(await accepts(c, pastCeiling(c))).toBe(false);
    },
  );
});

describe('business limits in the console (R3-31)', () => {
  resetBeforeEach();

  // Every limit's setting in Combined; a product's tree registers its own and the shared ones.
  const keys = [...new Set(LIMIT_CASES.map((c) => c.key))].filter(
    (key) => DEFAULT_EDITION === 'combined' || byKey.has(key),
  );
  it.each(keys.map((key) => [key] as const))(
    '%s: the console takes a value past the old bound, never past the ceiling',
    async (key) => {
      const c = LIMIT_CASES.find((x) => x.key === key)!;
      const setting = byKey.get(key)!;
      const row = await draft(setting, pastOld(c));
      expect(row.value).toBe(pastOld(c));
      await expect(draft(setting, pastCeiling(c))).rejects.toMatchObject({
        code: 'SETTING_INVALID',
      });
    },
  );
});

describe('a limit moved past its old CHECK, end to end', () => {
  resetBeforeEach();

  it('a cart takes 150,000 units once the console allows it, and the row is stored', async () => {
    const market = await m.market();
    // A large site's order: the seller stocks enough tiles (the same offer, upserted).
    await m.offer(SELLER, market.tiles, market.blr1, { pricePaise: '100000', stock: 200_000 });
    const put = (quantity: number) =>
      m.customer().PUT('/v1/cart/lines/{variantId}', {
        params: { path: { variantId: market.tiles } },
        body: { quantity, offerId: market.tileOffer },
      });

    const before = await put(150_000);
    expect(before.response.status).toBe(422);
    expect(before.error).toMatchObject({ error: { code: 'QUANTITY_INVALID' } });

    const setting = byKey.get('commerce.line.max_quantity')!;
    const row = await draft(setting, 200_000);
    if (row.status === 'draft') await h.deps.settings.activate(row.id, second);

    const after = await put(150_000);
    expect(after.response.status, JSON.stringify(after.error)).toBe(200);
    const stored = await h.service.db.select().from(commerceCartLines);
    expect(stored.map((l) => l.quantity)).toEqual([150_000]);

    // Past the ceiling the API refuses before the database is asked.
    expect((await put(10_000_001)).response.status).toBe(400);
  });
});
