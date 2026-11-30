// Substitutes for a BOQ row (docs/design/grounded-assistance.md §3.1, A1 to A10; plan TD-20):
// the plain view needs no model; a note cites the records it rests on and is rejected when it
// cites what it was not given, writes a new number or judges; a note writes nothing; only the
// buyer's approval replaces the row's product, after every material difference as it stands now
// is acknowledged, and it keeps a record; the switches; another buyer kept out; erasure.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  aiCalls,
  commerceBoqImports,
  commerceBoqSubstitutions,
  commerceSpecApprovals,
} from './schema';
import { commercePersonalData } from '../src/modules/commerce';
import { configValues } from '../src/modules/settings';
import { commerceFixtures, CUSTOMER, SELLER, TILE_PRICE } from './commerce-fixtures';
import { ORG_T, startHarness, type Harness } from './harness';

let h: Harness;
const f = commerceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const buyer = () => h.client('household-owner');
const enumAttr = (key: string, options: string[]) => ({
  key,
  label: key,
  type: 'enum',
  options,
  level: 'product',
  required: false,
  facet: true,
});

async function tile(
  tilesId: string,
  slug: string,
  brand: string,
  attributes: Record<string, string>,
) {
  const res = await f.admin().POST('/admin/catalogue/products', {
    body: {
      categoryId: tilesId,
      slug,
      title: slug.replace(/-/g, ' '),
      brand,
      description: 'A floor tile.',
      hsn: '69072100',
      attributes,
      variants: [{ sku: slug.toUpperCase().slice(0, 30), attributes: {} }],
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  await f.admin().POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id: res.data!.product.id } },
    body: { status: 'active' },
  });
  return { productId: res.data!.product.id, variantId: res.data!.product.variants[0]!.id };
}

const price = (items: Record<string, unknown>[]) =>
  f.admin().PUT('/admin/commerce/price-list', {
    body: { sellerOrgId: SELLER, city: 'Bengaluru', items } as never,
  });

/**
 * Tiles interchangeable by size and finish. The BOQ's row names the original (grey, Somany);
 * `near` is the same size and finish in ivory by Kajaria within a tenth of its price; `dear` is
 * outside the band; `other` is another size.
 */
async function setUp() {
  const set = await f.setUp();
  const specs = await f.admin().PUT('/admin/catalogue/categories/{id}', {
    params: { path: { id: set.tilesId } },
    body: {
      slug: 'tiles',
      name: 'tiles',
      attributes: [
        enumAttr('size', ['600x600', '800x800']),
        enumAttr('finish', ['matte', 'gloss']),
        enumAttr('colour', ['grey', 'ivory']),
      ],
      specKeys: ['size', 'finish'],
    } as never,
  });
  expect(specs.response.status, JSON.stringify(specs.error)).toBe(200);
  const matte = { size: '600x600', finish: 'matte' };
  const original = await tile(set.tilesId, 'matte-600-original', 'Somany', {
    ...matte,
    colour: 'grey',
  });
  const near = await tile(set.tilesId, 'matte-600-near', 'Kajaria', { ...matte, colour: 'ivory' });
  const dear = await tile(set.tilesId, 'matte-600-dear', 'Somany', { ...matte, colour: 'grey' });
  const other = await tile(set.tilesId, 'matte-800-other', 'Somany', {
    size: '800x800',
    finish: 'matte',
  });
  const prices = await price([
    { variantId: set.tiles, pricePaise: String(TILE_PRICE), unit: 'BOX' },
    { variantId: original.variantId, pricePaise: '100000', unit: 'BOX' },
    { variantId: near.variantId, pricePaise: '105000', unit: 'BOX' },
    { variantId: dear.variantId, pricePaise: '150000', unit: 'BOX' },
    { variantId: other.variantId, pricePaise: '100000', unit: 'BOX' },
  ]);
  expect(prices.response.status, JSON.stringify(prices.error)).toBe(200);
  const made = await buyer().POST('/v1/boqs', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      name: 'Our flat',
      rows: [
        { item: 'Matte tile MATTE-600-ORIGINAL', quantity: '4', unit: 'boxes', room: 'Hall' },
        { item: 'Mystery cladding stone', quantity: '4', unit: 'pcs', room: 'Porch' },
      ],
    } as never,
  });
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  expect(made.data!.rows[0]!.match).toMatchObject({
    status: 'matched',
    variantId: original.variantId,
  });
  return { set, original, near, dear, other, boqId: made.data!.id };
}

const row = (id: string, rowNo = 1) => ({ params: { path: { id, rowNo } } });
const PLACE = { city: 'Bengaluru' };
const view = (id: string, who = buyer(), rowNo = 1) =>
  who.GET('/v1/boqs/{id}/rows/{rowNo}/substitutes', {
    params: { path: { id, rowNo }, query: PLACE },
  });
const note = (id: string, who = buyer()) =>
  who.POST('/v1/boqs/{id}/rows/{rowNo}/substitutes/note', { ...row(id), body: PLACE });
const approve = (id: string, body: Record<string, unknown>, who = buyer()) =>
  who.POST('/v1/boqs/{id}/rows/{rowNo}/substitution', {
    ...row(id),
    body: { ...PLACE, ...body } as never,
  });
const MATERIAL = ['brand', 'attribute:colour'];

async function setting(key: string, value: unknown) {
  h.clock.advance(1_000);
  const now = h.clock.now();
  await h.service.db.insert(configValues).values({
    id: newId('cfv'),
    key,
    scope: 'default',
    value,
    validFrom: now,
    status: 'active',
    approval: 'one',
    createdBy: 'system',
    createdAt: now,
    activatedBy: 'system',
    activatedAt: now,
  });
  await h.deps.settings.reload();
}

const boqRow = async (id: string) =>
  (await h.service.db.select().from(commerceBoqImports).where(eq(commerceBoqImports.id, id)))[0]!
    .rows[0]!;
const substitutions = () => h.service.db.select().from(commerceBoqSubstitutions);

describe('the plain view (A7)', () => {
  it('lists the interchangeable products offered now with each difference, without a model', async () => {
    const { boqId, original, near } = await setUp();
    const res = await view(boqId);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data).toMatchObject({
      boqId,
      rowNo: 1,
      enabled: true,
      notes: true,
      quantity: 4,
      current: {
        product: { variantId: original.variantId, brand: 'Somany' },
        offer: { pricePaise: '100000', unit: 'BOX' },
      },
      specApproval: null,
      history: [],
    });
    // Only the same size and finish within a tenth of the price: not `dear`, not `other`.
    expect(res.data!.substitutes.map((s) => s.product.variantId)).toEqual([near.variantId]);
    expect(
      res.data!.substitutes[0]!.differences.map((d) => [d.key, d.from, d.to, d.material]),
    ).toEqual([
      ['brand', 'Somany', 'Kajaria', true],
      ['attribute:colour', 'grey', 'ivory', true],
      ['price', '₹1000', '₹1050', false],
    ]);
    expect(h.ai.requests).toHaveLength(0);
  });

  it('refuses a row with no product, and hides the BOQ from another buyer', async () => {
    const { boqId } = await setUp();
    const unmatched = await view(boqId, buyer(), 2);
    expect(unmatched.error?.error.code).toBe('ROW_NOT_MATCHED');
    const client = h.client('org-owner');
    expect((await view(boqId, client)).response.status).toBe(404);
    expect((await note(boqId, client)).response.status).toBe(404);
    expect(
      (await approve(boqId, { variantId: newId('var'), acknowledged: [] }, client)).response.status,
    ).toBe(404);
  });
});

describe('the note (A1 to A6)', () => {
  it('cites the records each point rests on, sends no id or seller, and writes nothing', async () => {
    const { boqId, near } = await setUp();
    const before = await boqRow(boqId);
    const res = await note(boqId);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const answer = res.data as {
      draft: {
        points: {
          text: string;
          cites: { key: string; source: { kind: string; id: string | null; label: string } }[];
        }[];
      };
      meta: { aiGenerated: true; purpose: string; callId: string };
    };
    expect(answer.meta).toMatchObject({ aiGenerated: true, purpose: 'substitution_note' });
    expect(answer.draft.points.length).toBeGreaterThan(0);
    for (const point of answer.draft.points) expect(point.cites.length).toBeGreaterThan(0);
    const cited = answer.draft.points.flatMap((p) => p.cites);
    expect(
      cited.some((c) => c.source.kind === 'offer' && c.source.label === 'matte 600 near'),
    ).toBe(true);
    // A1: keyed facts only; no platform id reaches the provider.
    const sent = JSON.stringify(h.ai.requests.at(-1)!.parts);
    expect(sent).toContain('Substitute A');
    expect(sent).not.toContain(near.variantId);
    expect(sent).not.toContain(SELLER);
    expect(sent).not.toContain(boqId);
    // A6: the BOQ is as it was, and nothing is kept but the call's log.
    expect(await boqRow(boqId)).toEqual(before);
    expect(await substitutions()).toEqual([]);
    const [call] = await h.service.db
      .select()
      .from(aiCalls)
      .where(eq(aiCalls.id, answer.meta.callId));
    expect(call).toMatchObject({ purpose: 'substitution_note', outcome: 'ok', actorRef: CUSTOMER });
  });

  it.each([
    ['a fact it was not given', { text: 'Substitute A is in stock.', cites: ['f99'] }],
    [
      'a number its facts do not write',
      { text: 'Substitute A costs ₹50 more.', cites: ['f1', 'f2'] },
    ],
    ['a judgment', { text: 'Substitute A is equivalent to the row’s tile.', cites: ['f2'] }],
  ])('is rejected when the model writes %s, and the plain view stands', async (_, point) => {
    const { boqId } = await setUp();
    h.ai.answer({ points: [{ text: 'Substitute A is by Kajaria.', cites: ['f2'] }, point] });
    const res = await note(boqId);
    expect(res.response.status).toBe(200);
    expect(res.data).toEqual({ draft: null, reason: 'ungrounded' });
    expect((await view(boqId)).data!.substitutes).toHaveLength(1);
  });

  it('answers why there is none when the model fails, refuses or is switched off', async () => {
    const { boqId } = await setUp();
    h.ai.inject('fail');
    expect((await note(boqId)).data).toEqual({ draft: null, reason: 'failed' });
    h.ai.inject('refuse');
    expect((await note(boqId)).data).toEqual({ draft: null, reason: 'refused' });
    h.ai.inject('invalid');
    expect((await note(boqId)).data).toEqual({ draft: null, reason: 'invalid_output' });
    // Ops' switch for the purpose at the gateway.
    const off = await h.client('staff-admin').PUT('/admin/ai/purposes/{purpose}', {
      params: { path: { purpose: 'substitution_note' } },
      body: { enabled: false, dailyQuota: 100, version: 0 },
    });
    expect(off.response.status, JSON.stringify(off.error)).toBe(200);
    expect((await note(boqId)).data).toEqual({ draft: null, reason: 'disabled' });
    // The capability's own switch (A10): no call is made.
    const calls = h.ai.requests.length;
    await setting('commerce.assist.substitution_notes', false);
    expect((await note(boqId)).data).toEqual({ draft: null, reason: 'disabled' });
    expect(h.ai.requests).toHaveLength(calls);
    expect((await view(boqId)).data).toMatchObject({ enabled: true, notes: false });
  });
});

describe('the buyer’s approval (§3.1)', () => {
  it('replaces the row’s product only once every material difference is acknowledged', async () => {
    const { boqId, original, near } = await setUp();
    const drafted = (await note(boqId)).data as { meta: { callId: string; model: string } };
    const missing = await approve(boqId, { variantId: near.variantId, acknowledged: ['brand'] });
    expect(missing.response.status).toBe(409);
    expect(missing.error?.error).toMatchObject({
      code: 'DIFFERENCES_CHANGED',
      details: { unacknowledged: ['attribute:colour'] },
    });
    expect((await boqRow(boqId)).match.variantId).toBe(original.variantId);

    const res = await approve(boqId, {
      variantId: near.variantId,
      acknowledged: MATERIAL,
      aiCallId: drafted.meta.callId,
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data!.substitution).toMatchObject({
      rowNo: 1,
      fromVariantId: original.variantId,
      toVariantId: near.variantId,
      acknowledged: MATERIAL,
      aiNote: true,
      approvedBy: CUSTOMER,
    });
    // The row is the buyer's own choice now; its quantity stands.
    expect(await boqRow(boqId)).toMatchObject({
      match: { status: 'matched', variantId: near.variantId, source: 'buyer', confirmed: true },
      cartQuantity: 4,
    });
    const [kept] = await substitutions();
    expect(kept).toMatchObject({
      boqId,
      city: 'Bengaluru',
      quantity: 4,
      aiCallId: drafted.meta.callId,
      aiModel: drafted.meta.model,
      approvedBy: CUSTOMER,
    });
    expect(kept!.differences.map((d) => d.key)).toEqual(['brand', 'attribute:colour', 'price']);
    expect((await view(boqId)).data!.history).toHaveLength(1);
  });

  it('judges the substitute as it stands now: a price a business must acknowledge, one no longer offered', async () => {
    const { boqId, near, dear, other } = await setUp();
    for (const variantId of [dear.variantId, other.variantId, newId('var')]) {
      const res = await approve(boqId, { variantId, acknowledged: MATERIAL });
      expect(res.error?.error.code).toBe('NOT_A_SUBSTITUTE');
    }
    await setting('commerce.substitutions.material', ['attribute', 'brand', 'price']);
    const priced = await approve(boqId, { variantId: near.variantId, acknowledged: MATERIAL });
    expect(priced.error?.error).toMatchObject({
      code: 'DIFFERENCES_CHANGED',
      details: { unacknowledged: ['price'] },
    });
    expect(await substitutions()).toEqual([]);
    const ok = await approve(boqId, {
      variantId: near.variantId,
      acknowledged: [...MATERIAL, 'price'],
    });
    expect(ok.response.status, JSON.stringify(ok.error)).toBe(201);
    expect(ok.data!.substitution.aiNote).toBe(false);
  });

  it('keeps the buyer’s own quantity, and of what was acknowledged only the differences’ keys', async () => {
    const { boqId, near } = await setUp();
    const own = await buyer().PUT('/v1/boqs/{id}/rows/{rowNo}', {
      ...row(boqId),
      body: { quantity: 7 },
    });
    expect(own.response.status, JSON.stringify(own.error)).toBe(200);
    const res = await approve(boqId, {
      variantId: near.variantId,
      acknowledged: [...MATERIAL, 'not-a-difference'],
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data!.substitution.acknowledged).toEqual(MATERIAL);
    expect(await boqRow(boqId)).toMatchObject({
      match: { variantId: near.variantId },
      cartQuantity: 7,
      conversion: 'as_given',
    });
    expect((await substitutions())[0]).toMatchObject({ quantity: 7, acknowledged: MATERIAL });
  });

  it('holds a product whose specification the business approved: acknowledged under warn, refused under block, on the row’s own fix too', async () => {
    const { original, near } = await setUp();
    const purchaser = () => h.client('trade-purchaser');
    const made = await purchaser().POST('/v1/boqs', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        name: 'Villa C',
        orgId: ORG_T,
        rows: [{ item: 'Matte tile MATTE-600-ORIGINAL', quantity: '4', unit: 'boxes' }],
      } as never,
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const boqId = made.data!.id;
    const now = h.clock.now();
    await h.service.db.insert(commerceSpecApprovals).values({
      id: newId('spe'),
      buyerOrgId: ORG_T,
      variantId: original.variantId,
      specRevision: 'R1',
      specification: 'Grey matte 600x600.',
      status: 'approved',
      requestedBy: 'usr_asked',
      requestedAt: now,
      decidedBy: 'usr_decided',
      decidedAt: now,
      version: 2,
      updatedAt: now,
    });
    const ALL = [...MATERIAL, 'spec_approval'];

    // warn (the default): shown, and one more difference to acknowledge.
    const seen = (await view(boqId, purchaser())).data!;
    expect(seen.specApproval).toMatchObject({ policy: 'warn' });
    expect(seen.substitutes[0]!.differences.at(-1)).toMatchObject({
      key: 'spec_approval',
      material: true,
    });
    const unacknowledged = await approve(
      boqId,
      { variantId: near.variantId, acknowledged: MATERIAL },
      purchaser(),
    );
    expect(unacknowledged.error?.error).toMatchObject({
      code: 'DIFFERENCES_CHANGED',
      details: { unacknowledged: ['spec_approval'] },
    });

    // block: refused, and the row's own fix does not go round it.
    await setting('commerce.substitutions.spec_approved', 'block');
    const blocked = await approve(
      boqId,
      { variantId: near.variantId, acknowledged: ALL },
      purchaser(),
    );
    expect(blocked.response.status).toBe(409);
    expect(blocked.error?.error.code).toBe('SPEC_APPROVED');
    const fixed = await purchaser().PUT('/v1/boqs/{id}/rows/{rowNo}', {
      ...row(boqId),
      body: { variantId: near.variantId },
    });
    expect(fixed.response.status).toBe(409);
    expect(fixed.error?.error.code).toBe('SPEC_APPROVED');
    expect(await substitutions()).toEqual([]);

    await setting('commerce.substitutions.spec_approved', 'warn');
    const done = await approve(
      boqId,
      { variantId: near.variantId, acknowledged: ALL },
      purchaser(),
    );
    expect(done.response.status, JSON.stringify(done.error)).toBe(201);
    expect((await substitutions())[0]).toMatchObject({ acknowledged: ALL });
    expect((await substitutions())[0]!.specApprovalId).not.toBeNull();
  });

  it('takes a note’s call only from the person and row it was written for', async () => {
    const { boqId, near } = await setUp();
    const unknown = await approve(boqId, {
      variantId: near.variantId,
      acknowledged: MATERIAL,
      aiCallId: newId('aic'),
    });
    expect(unknown.error?.error.code).toBe('AI_CALL_UNKNOWN');
    expect(await substitutions()).toEqual([]);
  });

  it('is switched off per business: nothing shown, nothing approved', async () => {
    const { boqId, near } = await setUp();
    await setting('commerce.substitutions.enabled', false);
    expect((await view(boqId)).data).toMatchObject({
      enabled: false,
      notes: false,
      substitutes: [],
    });
    expect((await note(boqId)).data).toEqual({ draft: null, reason: 'disabled' });
    const res = await approve(boqId, { variantId: near.variantId, acknowledged: MATERIAL });
    expect(res.response.status).toBe(403);
    expect(res.error?.error.code).toBe('SUBSTITUTIONS_OFF');
  });

  it('exports a person’s substitutions with their BOQs and erases them together', async () => {
    const { boqId, near } = await setUp();
    const res = await approve(boqId, { variantId: near.variantId, acknowledged: MATERIAL });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const commerce = commercePersonalData({ db: h.service.db, clock: h.clock });
    expect((await commerce.export(CUSTOMER)).boq_substitutions).toHaveLength(1);
    await commerce.erase(CUSTOMER, {
      requestId: 'dsr_01M4T0000000000000000TD20R1',
      at: h.clock.now(),
    });
    expect(await substitutions()).toEqual([]);
  });
});
