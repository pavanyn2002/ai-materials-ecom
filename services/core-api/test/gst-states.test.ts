// GST states and union territories as data (docs/design/adaptability.md §4.1, D-ADAPT-5; R3-14):
// the seeded `tax.gst.states` row is the shipped snapshot; a rule pack adds a territory from a
// date and cities (and the pricing reader behind addresses' places of supply) accept it from then;
// a code the list retires stays on the records that have it and is refused only on new ones; the
// list served to the apps is the one in force; a list that does not fit is refused.
import { GST_STATES as SHIPPED, type GstState } from '@platform/contracts/gst-states';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GST_STATES, gstStates, PLACE_KINDS } from '../src/modules/pricing';
import { configValues } from '../src/modules/settings';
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
});

const finance = () => h.client('staff-settings-second');
const secondFinance = () => h.client('staff-tax-second');
const admin = () => h.client('staff-admin');

/** The day the pack's list starts (the harness's clock is 2026-10-13). */
const FROM = '2026-11-01T00:00:00+05:30';
const ADDED: GstState = {
  code: '39',
  name: 'New Territory',
  kind: 'ut',
  gstinPrefix: '39',
  addressCode: 'NT',
};
/** From FROM: a new territory, and Lakshadweep (31, LD) retired into it. */
const LATER: GstState[] = [
  ...SHIPPED.map((s) => (s.code === '31' ? { ...s, legacyOf: '39' } : s)),
  ADDED,
];

const pack = () =>
  JSON.stringify({
    pack: 'IN-TEST-STATES',
    version: 1,
    country: 'IN',
    rows: [
      {
        key: 'tax.gst.states',
        value: LATER,
        validFrom: FROM,
        citation: 'Territory reorganisation under test',
      },
    ],
    cases: [
      {
        name: 'The new territory is unknown before its date',
        check: 'gstState',
        input: { at: '2026-10-20', code: 'NT' },
        expect: { gstCode: null, inUse: false },
      },
      {
        name: 'The new territory from its date',
        check: 'gstState',
        input: { at: '2026-11-15', code: 'NT' },
        expect: { gstCode: '39', name: 'New Territory', inUse: true },
      },
      {
        name: 'Lakshadweep is retired, still known',
        check: 'gstState',
        input: { at: '2026-11-15', code: 'LD' },
        expect: { gstCode: '31', inUse: false, retired: true },
      },
    ],
  });

/** Imports the pack, accepts its row, reviews it and has a second person activate it. */
async function activated() {
  const imported = await finance().POST('/admin/settings/packs', { body: { content: pack() } });
  expect(imported.response.status, JSON.stringify(imported.error)).toBe(201);
  const { id, rows } = imported.data!;
  const decided = await finance().POST('/admin/settings/packs/{id}/rows/{rowId}/decision', {
    params: { path: { id, rowId: rows[0]!.id } },
    body: { decision: 'accept' },
  });
  expect(decided.response.status).toBe(200);
  const reviewed = await finance().POST('/admin/settings/packs/{id}/review', {
    params: { path: { id } },
  });
  expect(reviewed.response.status, JSON.stringify(reviewed.error)).toBe(200);
  expect(reviewed.data!.cases.map((c) => [c.name, c.pass])).toEqual([
    ['The new territory is unknown before its date', true],
    ['The new territory from its date', true],
    ['Lakshadweep is retired, still known', true],
  ]);
  const active = await secondFinance().POST('/admin/settings/packs/{id}/activate', {
    params: { path: { id } },
    body: { acceptLateStart: false },
  });
  expect(active.response.status, JSON.stringify(active.error)).toBe(200);
}

const city = (slug: string, name: string, stateCode: string) =>
  admin().POST('/admin/cities', { body: { slug, name, stateCode, pincodePrefixes: [] } });

describe('the GST state list (R3-14)', () => {
  it('is seeded as the shipped snapshot, and served to the apps', async () => {
    const [seeded] = await h.service.db
      .select()
      .from(configValues)
      .where(and(eq(configValues.key, 'tax.gst.states'), eq(configValues.status, 'active')));
    expect(seeded).toMatchObject({ createdBy: 'system', scope: 'default', approval: 'two' });
    expect(seeded!.value).toEqual(SHIPPED);
    expect(seeded!.citation).toMatch(/pending CA review/);
    // The registry's default (C10) is the same list, and the register answers it.
    expect(GST_STATES.default).toEqual(SHIPPED);
    expect(h.deps.settings.at(GST_STATES)).toEqual(SHIPPED);
    const served = await h.client().GET('/v1/settings/public');
    expect(served.data?.values['tax.gst.states']).toEqual(SHIPPED);
    const states = gstStates(h.deps.settings);
    expect(states.inUseOf(PLACE_KINDS)).toHaveLength(36);
    expect(states.gstCode('KA')).toBe('29');
    expect(states.isRetired('25')).toBe(true);
  });

  it('takes a territory a pack adds from its date; a retired code stays on stored records', async () => {
    // Before the pack: a city in Lakshadweep, as any state in use.
    const island = await city('kavaratti', 'Kavaratti', '31');
    expect(island.response.status, JSON.stringify(island.error)).toBe(201);
    await activated();

    // Scheduled, not yet in force: the territory is still refused, and not announced.
    const early = await city('new-town', 'New Town', '39');
    expect(early.response.status).toBe(422);
    expect(early.error?.error.code).toBe('VALIDATION_FAILED');
    expect((await h.client().GET('/v1/settings/public')).data?.values['tax.gst.states']).toEqual(
      SHIPPED,
    );
    expect(gstStates(h.deps.settings).gstCode('NT')).toBeUndefined();

    h.clock.set(new Date(FROM));
    const fresh = await city('new-town', 'New Town', '39');
    expect(fresh.response.status, JSON.stringify(fresh.error)).toBe(201);
    expect(fresh.data).toMatchObject({ stateCode: '39' });
    // An address in the territory has a place of supply; one in the retired code keeps its own.
    const states = gstStates(h.deps.settings);
    expect(states.gstCode('NT')).toBe('39');
    expect(states.gstCode('LD')).toBe('31');
    expect(states.inUse('LD', PLACE_KINDS)).toBe(false);
    expect((await h.client().GET('/v1/settings/public')).data?.values['tax.gst.states']).toEqual(
      LATER,
    );

    // A new city may no longer name the retired code; the stored one keeps it and still changes.
    expect((await city('agatti', 'Agatti', '31')).response.status).toBe(422);
    const renamed = await admin().PATCH('/admin/cities/{slug}', {
      params: { path: { slug: 'kavaratti' } },
      body: { name: 'Kavaratti Island', version: island.data!.version },
    });
    expect(renamed.response.status, JSON.stringify(renamed.error)).toBe(200);
    expect(renamed.data).toMatchObject({ name: 'Kavaratti Island', stateCode: '31' });
    // Documents dated before the change read the list they were made under.
    expect(gstStates(h.deps.settings, new Date('2026-10-20T00:00:00+05:30')).inUse('LD')).toBe(
      true,
    );
  });

  it('refuses a list that does not fit, and a city outside India’s states', async () => {
    const duplicate = await finance().POST('/admin/settings/{key}/values', {
      params: { path: { key: 'tax.gst.states' } },
      body: {
        value: [...SHIPPED, { ...ADDED, code: '29' }],
        validFrom: FROM,
        citation: 'Under test',
      },
    });
    expect(duplicate.response.status).toBe(422);
    expect(JSON.stringify(duplicate.error)).toContain('code 29 appears twice');
    const unknownField = await finance().POST('/admin/settings/{key}/values', {
      params: { path: { key: 'tax.gst.states' } },
      body: {
        value: [{ code: '29', name: 'Karnataka', kind: 'state', capital: 'Bengaluru' }],
        validFrom: FROM,
        citation: 'Under test',
      },
    });
    expect(JSON.stringify(unknownField.error)).toContain('unknown field capital');
    // 96 and 97 are places of supply, never a city's state; nor is an address's letters, which
    // the route's schema refuses before the list is read (two digits, R3-01).
    for (const code of ['96', '97']) {
      expect((await city('elsewhere', 'Elsewhere', code)).response.status).toBe(422);
    }
    expect((await city('elsewhere', 'Elsewhere', 'KA')).response.status).toBe(400);
  });
});
