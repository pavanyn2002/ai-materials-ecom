// Levies in pricing (docs/design/adaptability.md §4.2; R3-15, R3-16), on Postgres:
// `tax.levies.list` seeded with GST alone, so nothing is priced differently (C10). Since R3-16 a
// cess can be put in force (two people, cited, from a date): from its date the cart, the
// checkout and the order charge it, the order's sum holding it (core-api 0138); before it, and
// without it, everything is as it was. A levy rate is cited and starts on a later IST day.
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createLevyRates,
  nextIstDayStart,
  SHIPPED_LEVIES,
  TAX_LEVIES,
  type LevyDefinition,
} from '../src/modules/pricing';
import { configValues, type SettingsReader } from '../src/modules/settings';
import { SITE } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';
import { previewDrafts } from './preview-helpers';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
});

const finance = () => h.client('staff-settings-second');
const secondFinance = () => h.client('staff-tax-second');
const admin = () => h.client('staff-admin');

/** The harness's clock is 13 October 2026; the levy starts next month. */
const FROM = '2026-11-15T00:00:00+05:30';
/** The same instant as a rate's `effectiveFrom`: Pricing's rate routes take UTC, as GST rates'. */
const RATE_FROM = new Date(FROM).toISOString();
const AFTER = new Date('2026-11-16T06:00:00.000Z');
const CESS: LevyDefinition = {
  code: 'CESS_TEST',
  name: 'A cess under test',
  invoiceLabel: 'Cess',
  computation: 'ad_valorem_plus_specific',
  base: 'taxable_value',
  appliesTo: 'goods',
  ledgerKey: 'levy_payable_cess_test',
  returnColumn: 'cess',
  // LEVY-1: the most one person's rate may give it: 10%, and ₹100 a unit.
  maxRateBps: 1_000,
  maxSpecificPaise: 10_000,
};

const CITE = 'Notification under test, 2026';
const WITH_CESS = [...SHIPPED_LEVIES, CESS];

/** A reader whose `tax.levies.list` is `levies`: the rates' own checks. */
const listing = (levies: readonly LevyDefinition[]) =>
  ({
    at: () => {
      throw new Error('only tax.levies.list is read');
    },
    ref: (d: { key: string }) => ({
      key: d.key,
      rowId: 'cfv_01M4T0000000000000000000CS',
      value: levies,
    }),
  }) as unknown as SettingsReader;
const cessListed = listing(WITH_CESS);

const addRate = (body: Record<string, unknown>) =>
  finance().POST('/admin/pricing/levy-rates', { body: body as never });

const cart = async () => {
  const res = await m.customer().GET('/v1/cart', { params: { query: { addressId: SITE } } });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
};
const checkOut = () =>
  m.customer().POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: SITE, contact: CONTACT },
  });

describe('levies in pricing (R3-15)', () => {
  it('ships GST as the only levy, seeded and cited, with no rates', async () => {
    const [seeded] = await h.service.db
      .select()
      .from(configValues)
      .where(and(eq(configValues.key, 'tax.levies.list'), eq(configValues.status, 'active')));
    expect(seeded).toMatchObject({ createdBy: 'system', approval: 'two', scope: 'default' });
    expect(seeded!.value).toEqual(SHIPPED_LEVIES);
    expect(seeded!.citation).toMatch(/pending CA review/);
    const listed = await admin().GET('/admin/pricing/levies', { params: { query: {} } });
    expect(listed.response.status, JSON.stringify(listed.error)).toBe(200);
    expect(listed.data).toEqual({
      levies: SHIPPED_LEVIES,
      settingRowId: seeded!.id,
      rates: [],
    });
  });

  it('refuses a list without GST, and rates for a levy not in force or for GST', async () => {
    const noGst = await finance().POST('/admin/settings/{key}/values', {
      params: { path: { key: TAX_LEVIES.key } },
      body: { value: [CESS], validFrom: FROM, citation: 'Under test' },
    });
    expect(noGst.response.status).toBe(422);
    expect(JSON.stringify(noGst.error)).toContain('must list GST once');
    const body = { code: '6907', rateBps: 100, effectiveFrom: RATE_FROM, citation: CITE };
    expect((await addRate({ ...body, levyCode: 'CESS_TEST' })).error?.error.code).toBe(
      'LEVY_UNKNOWN',
    );
    expect((await addRate({ ...body, levyCode: 'GST' })).error?.error.code).toBe('LEVY_UNKNOWN');
    // Pricing staff read the page; only Finance adds a levy's rate.
    const byOps = await admin().POST('/admin/pricing/levy-rates', {
      body: { ...body, levyCode: 'CESS_TEST' } as never,
    });
    expect(byOps.response.status).toBe(403);
  });

  it('a cess in force (R3-16): two people put it in force; from its date the order charges it', async () => {
    const set = await m.market();
    // Drafted by one person, cited and dated; a second activates it (two-person, statutory).
    const drafted = await finance().POST('/admin/settings/{key}/values', {
      params: { path: { key: TAX_LEVIES.key } },
      body: { value: WITH_CESS, validFrom: FROM, citation: CITE },
    });
    expect(drafted.response.status, JSON.stringify(drafted.error)).toBe(201);
    // A6: a tax change is activated after a preview of it (adaptability.md §10.2).
    await previewDrafts(h, { settings: [drafted.data!.id] });
    const activated = await secondFinance().POST('/admin/settings/values/{id}/activate', {
      params: { path: { id: drafted.data!.id } },
    });
    expect(activated.response.status, JSON.stringify(activated.error)).toBe(200);
    // Its rate for tiles: 1% of the value plus ₹5 a box, from the same date.
    const rate = await addRate({
      levyCode: CESS.code,
      code: '6907',
      rateBps: 100,
      specificPaise: '500',
      uqc: 'BOX',
      effectiveFrom: RATE_FROM,
      citation: CITE,
    });
    expect(rate.response.status, JSON.stringify(rate.error)).toBe(201);
    // Before its date the tiles are priced and bought as before.
    await m.addToCart(set.tiles, 10, set.tileOffer);
    const before = await cart();
    const plain = before.lines.find((l) => l.variantId === set.tiles)!;
    expect(plain).toMatchObject({ taxablePaise: '1000000', gstPaise: '180000' });
    expect(plain).not.toHaveProperty('levies');
    expect(before.totals).not.toHaveProperty('levyPaise');
    // After it, the cart shows the cess in its total and the order holds it in its sum.
    h.clock.set(AFTER);
    const after = await cart();
    const tiles = after.lines.find((l) => l.variantId === set.tiles)!;
    expect(tiles).toMatchObject({
      taxablePaise: '1000000',
      gstPaise: '180000',
      levyPaise: '15000',
      totalPaise: '1195000',
    });
    expect(tiles.levies?.[0]).toMatchObject({ code: CESS.code, amountPaise: '15000' });
    expect(after.totals?.levyPaise).toBe('15000');
    const bought = await checkOut();
    expect(bought.response.status, JSON.stringify(bought.error)).toBe(201);
    const order = await m.order(bought.data!.checkout.orders[0]!.id);
    expect([order.taxablePaise, order.gstPaise, order.levyPaise, order.amountPaise]).toEqual([
      1_000_000n,
      180_000n,
      15_000n,
      1_195_000n,
    ]);
    expect(order.lines[0]).toMatchObject({
      levyPaise: '15000',
      levies: [{ code: CESS.code, label: 'Cess', returnColumn: 'cess', amountPaise: '15000' }],
    });
    // Its levy is one of the order's frozen terms, and its sum holds it (0138).
    const refused = await h.service.db
      .execute(sql`update materials_orders set levy_paise = levy_paise + 1 where id = ${order.id}`)
      .then(() => null)
      .catch((error: unknown) => error);
    expect(refused).not.toBeNull();
    const listed = await admin().GET('/admin/pricing/levies', { params: { query: {} } });
    expect(listed.data?.levies.map((l) => l.code)).toEqual(['GST', CESS.code]);
  });

  it('a levy rate is cited and starts on a later IST day; its specific part within the CHECK', async () => {
    const base = { levyCode: CESS.code, code: '6907', rateBps: 100, effectiveFrom: RATE_FROM };
    // The citation is required, 1 to 500 characters.
    expect((await addRate(base)).response.status).toBe(400);
    expect((await addRate({ ...base, citation: '   ' })).response.status).toBe(400);
    expect((await addRate({ ...base, citation: 'x'.repeat(501) })).response.status).toBe(400);
    // Later today (IST) is too soon: one person adds it, so it never moves a price the same day.
    const today = await addRate({
      ...base,
      citation: CITE,
      effectiveFrom: '2026-10-13T17:30:00.000Z',
    });
    expect(today.response.status).toBe(422);
    expect(today.error?.error.code).toBe('EFFECTIVE_TOO_SOON');
    // Paise per unit above the CHECK's 10^11 is refused at the schema (400), not by Postgres (500).
    const perUnit = { ...base, citation: CITE, specificPaise: '100000000001', uqc: 'BOX' };
    expect((await addRate(perUnit)).response.status).toBe(400);
    expect((await addRate({ ...perUnit, specificPaise: '999999999999' })).response.status).toBe(
      400,
    );
    // At the ceiling the schema passes; the cess is not in force, so the levy is unknown.
    const ceiling = await addRate({ ...perUnit, specificPaise: '100000000000' });
    expect(ceiling.error?.error.code).toBe('LEVY_UNKNOWN');
  });

  it('with a levy listed, a rate is stored with its citation and found by the lookup', async () => {
    const rates = createLevyRates({ db: h.service.db, clock: h.clock, settings: cessListed });
    const actor = { userId: 'usr_01M4T0000000000000000000FN' };
    const input = {
      levyCode: CESS.code,
      code: '6907',
      rateBps: 100,
      specificPaise: 500n,
      uqc: 'BOX',
      citation: `  ${CITE}  `,
    };
    const soonest = nextIstDayStart(h.clock.now());
    // 13 October, 11:30 IST: the soonest is 14 October, 00:00 IST.
    expect(soonest.toISOString()).toBe('2026-10-13T18:30:00.000Z');
    const codeOf = (error: unknown) => (error as { code?: string }).code;
    const tooSoon = await rates
      .addLevyRate({ ...input, effectiveFrom: new Date(soonest.getTime() - 1) }, actor)
      .catch(codeOf);
    expect(tooSoon).toBe('EFFECTIVE_TOO_SOON');
    const uncited = await rates
      .addLevyRate({ ...input, citation: ' ', effectiveFrom: soonest }, actor)
      .catch(codeOf);
    expect(uncited).toBe('LEVY_RATE_INVALID');
    const row = await rates.addLevyRate({ ...input, effectiveFrom: soonest }, actor);
    expect(row).toMatchObject({ citation: CITE, effectiveFrom: soonest, specificPaise: 500n });
    const charges = await rates.levyCharges('goods', '69072100', 'BOX', AFTER);
    expect(charges).toEqual([
      expect.objectContaining({ code: CESS.code, rateId: row.id, specificPaise: 500n, uqc: 'BOX' }),
    ]);
    // Per unit as well as by value: a line in another UQC has no rate it can use.
    expect(await rates.levyCharges('goods', '69072100', 'BAG', AFTER)).toBeUndefined();
    const listed = await admin().GET('/admin/pricing/levies', { params: { query: {} } });
    expect(listed.data?.rates).toEqual([expect.objectContaining({ id: row.id, citation: CITE })]);
  });

  it('one person’s rate stays within the ceilings two people listed on the levy (LEVY-1)', async () => {
    const rates = createLevyRates({ db: h.service.db, clock: h.clock, settings: cessListed });
    const actor = { userId: 'usr_01M4T0000000000000000000FN' };
    const effectiveFrom = nextIstDayStart(h.clock.now());
    const input = {
      levyCode: CESS.code,
      code: '6907',
      rateBps: 100,
      specificPaise: 500n,
      uqc: 'BOX',
      citation: CITE,
      effectiveFrom,
    };
    const refusal = (error: unknown) => {
      const e = error as { code?: string; details?: unknown };
      return { code: e.code, details: e.details };
    };
    const ceilings = { maxRateBps: 1_000, maxSpecificPaise: 10_000 };
    // A rate above 10%, or more than ₹100 a box: refused, the ceilings named.
    expect(await rates.addLevyRate({ ...input, rateBps: 1_001 }, actor).catch(refusal)).toEqual({
      code: 'LEVY_RATE_NOT_ALLOWED',
      details: ceilings,
    });
    expect(
      await rates.addLevyRate({ ...input, specificPaise: 10_001n }, actor).catch(refusal),
    ).toEqual({ code: 'LEVY_RATE_NOT_ALLOWED', details: ceilings });
    // A levy listed without a ceiling takes no rate of that part (fail closed).
    const { maxRateBps: _rate, maxSpecificPaise: _unit, ...bare } = CESS;
    const uncapped = createLevyRates({
      db: h.service.db,
      clock: h.clock,
      settings: listing([...SHIPPED_LEVIES, bare]),
    });
    expect(await uncapped.addLevyRate(input, actor).catch(refusal)).toEqual({
      code: 'LEVY_RATE_NOT_ALLOWED',
      details: { maxRateBps: null, maxSpecificPaise: null },
    });
    const rateOnly = createLevyRates({
      db: h.service.db,
      clock: h.clock,
      settings: listing([...SHIPPED_LEVIES, { ...bare, maxRateBps: 1_000 }]),
    });
    expect(await rateOnly.addLevyRate(input, actor).catch(refusal)).toEqual({
      code: 'LEVY_RATE_NOT_ALLOWED',
      details: { maxRateBps: 1_000, maxSpecificPaise: null },
    });
    // At the ceilings it is taken.
    const row = await rates.addLevyRate(
      { ...input, rateBps: 1_000, specificPaise: 10_000n },
      actor,
    );
    expect(row).toMatchObject({ rateBps: 1_000, specificPaise: 10_000n });
  });

  it('a list whose ceilings exceed a levy’s bounds is refused; Finance’s rate route names them', async () => {
    // The ceilings are fields of the two-person list, within the table's own bounds.
    const tooHigh = await finance().POST('/admin/settings/{key}/values', {
      params: { path: { key: TAX_LEVIES.key } },
      body: {
        value: [...SHIPPED_LEVIES, { ...CESS, maxRateBps: 1_000_001 }],
        validFrom: FROM,
        citation: CITE,
      },
    });
    expect(tooHigh.response.status).toBe(422);
    expect(JSON.stringify(tooHigh.error)).toContain('maxRateBps');
    const drafted = await finance().POST('/admin/settings/{key}/values', {
      params: { path: { key: TAX_LEVIES.key } },
      body: { value: WITH_CESS, validFrom: FROM, citation: CITE },
    });
    expect(drafted.response.status, JSON.stringify(drafted.error)).toBe(201);
    await previewDrafts(h, { settings: [drafted.data!.id] });
    const activated = await secondFinance().POST('/admin/settings/values/{id}/activate', {
      params: { path: { id: drafted.data!.id } },
    });
    expect(activated.response.status, JSON.stringify(activated.error)).toBe(200);
    const above = await addRate({
      levyCode: CESS.code,
      code: '6907',
      rateBps: 5_000,
      effectiveFrom: RATE_FROM,
      citation: CITE,
      specificPaise: '500',
      uqc: 'BOX',
    });
    expect(above.response.status).toBe(422);
    expect(above.error?.error).toMatchObject({
      code: 'LEVY_RATE_NOT_ALLOWED',
      details: { maxRateBps: 1_000, maxSpecificPaise: 10_000 },
    });
  });

  it('allows each Finance person 30 rates a minute, whoever else adds them (RL-1)', async () => {
    // staff-tax-second adds no rate elsewhere in this file (the limiter's window outlives a
    // test); an empty body is counted, then refused by validation.
    const flood = () => secondFinance().POST('/admin/pricing/levy-rates', { body: {} as never });
    for (let i = 0; i < 30; i += 1) expect((await flood()).response.status).toBe(400);
    const over = await flood();
    expect(over.response.status).toBe(429);
    expect(over.error?.error.code).toBe('RATE_LIMITED');
    expect((await addRate({})).response.status).toBe(400);
  });
});
