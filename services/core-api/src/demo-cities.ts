// The local and demo stacks' cities (D30; docs/design/cities.md §2): Hyderabad (Telangana, 36) live
// and Chennai (Tamil Nadu, 33) planned, each with the platform's registration in its state under a
// clearly fake test GSTIN, so a second city runs end to end. `pnpm seed:cities` and
// `pnpm seed:demo` write them; never production: the owner registers the real GSTINs (cities.md
// §9, owner).
import type { Db } from '@platform/outbox';
import { newId } from '@platform/kernel';
import { sql } from 'drizzle-orm';

/** Fake registrations: the shipped head office's test PAN in each state's GSTIN form. */
export const TEST_REGISTRATIONS = [
  { stateCode: '36', gstin: '36AAAAA0000A1Z5', address: 'Test office, Hyderabad, Telangana' },
  { stateCode: '33', gstin: '33AAAAA0000A1Z5', address: 'Test office, Chennai, Tamil Nadu' },
] as const;

export const TEST_CITIES = [
  {
    slug: 'hyderabad',
    name: 'Hyderabad',
    stateCode: '36',
    status: 'live',
    prefixes: ['500'],
    aliases: ['Secunderabad'],
  },
  {
    slug: 'chennai',
    name: 'Chennai',
    stateCode: '33',
    status: 'planned',
    prefixes: ['600'],
    aliases: ['Madras'],
  },
] as const;

/** From the start of the financial year, so documents dated this year find them. */
const FROM = new Date('2026-03-31T18:30:00.000Z');

/** The test cities and registrations where missing; how many of each were written. */
export async function seedTestCities(
  db: Db,
  now: Date,
): Promise<{ cities: number; registrations: number }> {
  let registrations = 0;
  for (const r of TEST_REGISTRATIONS) {
    for (const [key, value] of [
      ['brand.legal.gstin', r.gstin],
      ['brand.legal.address', r.address],
    ] as const) {
      const done = await db.execute(sql`
        insert into config_values (id, key, scope, value, valid_from, status, approval, note,
          created_by, created_at, activated_by, activated_at)
        select ${newId('cfv')}, ${key}, ${`state:${r.stateCode}`}, ${JSON.stringify(value)}::jsonb,
          ${FROM}, 'active', 'two', 'Test registration', 'system', ${now},
          'system', ${now}
        where not exists (select 1 from config_values
          where key = ${key} and scope = ${`state:${r.stateCode}`} and status = 'active')`);
      registrations += done.rowCount ?? 0;
    }
  }
  // Readers reload on the revision (configuration.md C9).
  await db.execute(sql`update config_revision set revision = revision + 1`);
  let cities = 0;
  for (const c of TEST_CITIES) {
    const done = await db.execute(sql`
      insert into city_registry (slug, name, state_code, status, pincode_prefixes, aliases, version,
        created_by, created_at, updated_at, launched_at)
      values (${c.slug}, ${c.name}, ${c.stateCode}, ${c.status},
        ${`{${c.prefixes.join(',')}}`}::text[], ${`{${c.aliases.join(',')}}`}::text[], 1,
        'system', ${now}, ${now},
        ${c.status === 'live' ? now : null})
      on conflict do nothing`);
    cities += done.rowCount ?? 0;
  }
  return { cities, registrations };
}
