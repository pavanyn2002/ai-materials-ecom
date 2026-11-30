// Quote and upload templates with the rate library (docs/design/templates.md T3, T5, §4): rates
// resolve person → organisation → platform and city before all-cities; a quote's totals are
// Pricing's; a later rate changes the next render, never one already made; upload templates
// follow their category.
import { auditLog } from '@platform/db-kit';
import { DEFAULT_EDITION, partOn } from '@platform/kernel';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pricingRates } from './schema';
import { ORG_A, ORG_B, startHarness, type Harness } from './harness';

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

const admin = () => h.client('staff-admin');
const owner = () => h.client('org-owner');
const org = { params: { path: { orgId: ORG_A } } };

/** The tiling service, with a labour line and a supply-and-fix line. */
async function tiling() {
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: '995454', rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  await admin().POST('/admin/catalogue/services', {
    body: { code: 'tiling', name: 'Tiling', trade: 'tiling', sacCode: '995454' } as never,
  });
  const item = async (name: string, unit: string, includesMaterials: boolean) =>
    (
      await admin().POST('/admin/catalogue/services/{code}/work-items', {
        params: { path: { code: 'tiling' } },
        body: { name, unit, includesMaterials } as never,
      })
    ).data!.id;
  return {
    floor: await item('Floor tiling, labour only', 'sqft', false),
    skirting: await item('Skirting, supply and fix', 'rft', true),
  };
}

async function platformCard(city: string | null, rates: Record<string, string>) {
  const card = await admin().POST('/admin/pricing/rate-cards', {
    body: { name: `Platform ${city ?? 'all'}`, city },
  });
  expect(card.response.status, JSON.stringify(card.error)).toBe(201);
  for (const [workItemId, ratePaise] of Object.entries(rates)) {
    const added = await admin().POST('/admin/pricing/rate-cards/{cardId}/rates', {
      params: { path: { cardId: card.data!.id } },
      body: { workItemId, ratePaise },
    });
    expect(added.response.status, JSON.stringify(added.error)).toBe(201);
  }
  return card.data!.id;
}

const quoteContent = (items: { floor: string; skirting: string }) => ({
  serviceCode: 'tiling',
  sections: [
    {
      title: 'Bathroom',
      lines: [
        { workItemId: items.floor, quantityVar: 'bathroom_floor' },
        { workItemId: items.skirting, quantity: '24' },
      ],
    },
  ],
  validityDays: 15,
});
const QUOTE_VARIABLES = { type: 'object' };

async function orgQuoteTemplate(content: Record<string, unknown>) {
  const created = await owner().POST('/v1/orgs/{orgId}/templates', {
    ...org,
    body: {
      type: 'quote',
      key: 'quote.bathroom',
      name: 'Bathroom tiling',
      content,
      variablesSchema: QUOTE_VARIABLES,
    },
  });
  expect(created.response.status, JSON.stringify(created.error)).toBe(201);
  const templateId = created.data!.id;
  await owner().POST('/v1/orgs/{orgId}/templates/{templateId}/publish', {
    params: { path: { orgId: ORG_A, templateId } },
  });
  return templateId;
}

const renderQuote = (templateId: string, variables: Record<string, unknown>) =>
  owner().POST('/v1/orgs/{orgId}/templates/{templateId}/render', {
    params: { path: { orgId: ORG_A, templateId } },
    body: { variables },
  });

type Quote = {
  sections: {
    lines: {
      amountPaise: string | null;
      rate: { source: string; ratePaise: string | null; rateId: string | null };
    }[];
  }[];
  totals: { taxablePaise: string; gstPaise: string; totalPaise: string; cgstPaise: string };
  complete: boolean;
  problems: { line: string; problem: string }[];
};

/**
 * The rate library and quote templates price the services catalogue's work items (Projects'); the
 * upload templates lay out the products catalogue (Materials'): each where the default edition has it.
 */
const describeServices = describe.runIf(
  partOn(DEFAULT_EDITION, 'catalogue.services') && partOn(DEFAULT_EDITION, 'pricing.rateCards'),
);

describeServices('the rate library (T5, §4)', () => {
  it('resolves the person’s card, then the organisation’s, then the platform’s, city first', async () => {
    const items = await tiling();
    await platformCard(null, { [items.floor]: '4000', [items.skirting]: '9000' });
    await platformCard('Bengaluru', { [items.floor]: '4500' });
    const resolve = (city: string) =>
      owner().GET('/v1/orgs/{orgId}/rate-cards/resolve', {
        params: {
          path: { orgId: ORG_A },
          query: { workItemIds: `${items.floor},${items.skirting}`, city },
        },
      });
    const byItem = async (city: string) =>
      Object.fromEntries(
        (await resolve(city)).data!.rates.map((r) => [r.workItemId, [r.owner, r.ratePaise]]),
      );
    expect(await byItem('Pune')).toEqual({
      [items.floor]: ['platform', '4000'],
      [items.skirting]: ['platform', '9000'],
    });
    expect(await byItem('bengaluru')).toEqual({
      [items.floor]: ['platform', '4500'],
      [items.skirting]: ['platform', '9000'],
    });

    const orgCard = await owner().POST('/v1/orgs/{orgId}/rate-cards', {
      ...org,
      body: { name: 'Our rates', city: null },
    });
    await owner().POST('/v1/orgs/{orgId}/rate-cards/{cardId}/rates', {
      params: { path: { orgId: ORG_A, cardId: orgCard.data!.id } },
      body: { workItemId: items.floor, ratePaise: '5000' },
    });
    const mine = await owner().POST('/v1/orgs/{orgId}/rate-cards', {
      ...org,
      body: { name: 'My rates', city: null, personal: true },
    });
    expect(mine.data?.ownerKind).toBe('member');
    await owner().POST('/v1/orgs/{orgId}/rate-cards/{cardId}/rates', {
      params: { path: { orgId: ORG_A, cardId: mine.data!.id } },
      body: { workItemId: items.skirting, ratePaise: '9500' },
    });
    expect(await byItem('Bengaluru')).toEqual({
      [items.floor]: ['org', '5000'],
      [items.skirting]: ['member', '9500'],
    });

    const cards = await owner().GET('/v1/orgs/{orgId}/rate-cards', org);
    expect(cards.data?.cards.map((c) => c.ownerKind).sort()).toEqual([
      'member',
      'org',
      'platform',
      'platform',
    ]);

    // The same person in another organisation: neither their card nor ORG_A's applies there.
    const elsewhere = await h
      .client('org-owner-elsewhere')
      .GET('/v1/orgs/{orgId}/rate-cards/resolve', {
        params: {
          path: { orgId: ORG_B },
          query: { workItemIds: `${items.floor},${items.skirting}`, city: 'Bengaluru' },
        },
      });
    expect(Object.fromEntries(elsewhere.data!.rates.map((r) => [r.workItemId, r.owner]))).toEqual({
      [items.floor]: 'platform',
      [items.skirting]: 'platform',
    });
  });

  it('keeps rates append-only, refuses the past and archived items, and audits', async () => {
    const items = await tiling();
    const card = await platformCard(null, { [items.floor]: '4000' });
    const add = (body: Record<string, string>) =>
      admin().POST('/admin/pricing/rate-cards/{cardId}/rates', {
        params: { path: { cardId: card } },
        body: { workItemId: items.floor, ratePaise: '4200', ...body },
      });
    const past = await add({
      effectiveFrom: new Date(h.clock.now().getTime() - 3_600_000).toISOString(),
    });
    expect(past.error?.error.code).toBe('EFFECTIVE_IN_PAST');
    expect((await add({ workItemId: 'wki_01M4T000000000000000000000' })).error?.error.code).toBe(
      'WORK_ITEM_INACTIVE',
    );
    const changed = await h.service.db
      .execute(sql`update pricing_rates set rate_paise = 1`)
      .catch((error: unknown) => error);
    expect(String((changed as { cause?: unknown }).cause)).toMatch(/append-only/);
    const audit = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.aggregateType, 'rate_card'));
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['pricing.rate_card.created', 'pricing.rate.added']),
    );
    // An organisation cannot add to the platform's card.
    const intrusion = await owner().POST('/v1/orgs/{orgId}/rate-cards/{cardId}/rates', {
      params: { path: { orgId: ORG_A, cardId: card } },
      body: { workItemId: items.floor, ratePaise: '1' },
    });
    expect(intrusion.response.status).toBe(404);
    const archived = await admin().POST('/admin/pricing/rate-cards/{cardId}/status', {
      params: { path: { cardId: card } },
      body: { status: 'archived' },
    });
    expect(archived.data?.status).toBe('archived');
    expect((await add({})).error?.error.code).toBe('RATE_CARD_ARCHIVED');
  });
});

describeServices('quote templates (T3, T5)', () => {
  it('price measured quantities from the rate library, with Pricing’s totals', async () => {
    const items = await tiling();
    await platformCard(null, { [items.floor]: '4550', [items.skirting]: '9000' });
    const templateId = await orgQuoteTemplate(quoteContent(items));
    const res = await renderQuote(templateId, {
      city: 'Bengaluru',
      quantities: { bathroom_floor: '82.5' },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const quote = res.data!.document as unknown as Quote;
    const lines = quote.sections[0]!.lines;
    // 82.5 × ₹45.50 = ₹3,753.75; 24 × ₹90 = ₹2,160.
    expect(lines.map((l) => l.amountPaise)).toEqual(['375375', '216000']);
    expect(lines.every((l) => l.rate.source === 'card' && l.rate.rateId)).toBe(true);
    expect(quote.totals).toMatchObject({
      taxablePaise: '591375',
      gstPaise: '106448',
      totalPaise: '697823',
      cgstPaise: '53224',
    });
    expect(quote.complete).toBe(true);
  });

  it('keep a rendered quote’s rates when the card changes, and show the new rate next time', async () => {
    const items = await tiling();
    const card = await platformCard(null, { [items.floor]: '4000', [items.skirting]: '9000' });
    const templateId = await orgQuoteTemplate(quoteContent(items));
    const vars = { city: 'Pune', quantities: { bathroom_floor: '10' } };
    const first = (await renderQuote(templateId, vars)).data!.document as unknown as Quote;
    h.clock.advance(60_000);
    await admin().POST('/admin/pricing/rate-cards/{cardId}/rates', {
      params: { path: { cardId: card } },
      body: { workItemId: items.floor, ratePaise: '4400' },
    });
    const next = (await renderQuote(templateId, vars)).data!.document as unknown as Quote;
    expect(first.sections[0]!.lines[0]!.amountPaise).toBe('40000');
    expect(next.sections[0]!.lines[0]!.amountPaise).toBe('44000');
    // The first quote names the rate it used, which still exists unchanged.
    const [used] = await h.service.db
      .select()
      .from(pricingRates)
      .where(eq(pricingRates.id, first.sections[0]!.lines[0]!.rate.rateId!));
    expect(used?.ratePaise).toBe(4000n);
  });

  it('flag missing rates and supply lines for unregistered vendors, and need every quantity', async () => {
    const items = await tiling();
    const templateId = await orgQuoteTemplate(quoteContent(items));
    const missing = await renderQuote(templateId, { city: 'Pune' });
    expect(missing.error?.error.code).toBe('VARIABLES_INVALID');
    const res = await renderQuote(templateId, {
      city: 'Pune',
      quantities: { bathroom_floor: '10' },
      vendorClassification: 'unregistered',
    });
    const quote = res.data!.document as unknown as Quote;
    expect(quote.complete).toBe(false);
    expect(quote.problems).toEqual([
      { line: '1.1', problem: 'rate_missing' },
      { line: '1.2', problem: 'rate_missing' },
      { line: '1.2', problem: 'materials_need_registered_vendor' },
    ]);
  });

  it('refuse work items that are unknown or of another service', async () => {
    const items = await tiling();
    const content = quoteContent(items);
    const unknown = await owner().POST('/v1/orgs/{orgId}/templates', {
      ...org,
      body: {
        type: 'quote',
        key: 'quote.bad',
        name: 'Bad',
        content: {
          ...content,
          sections: [
            {
              title: 'X1',
              lines: [{ workItemId: 'wki_01M4T000000000000000000000', quantity: '1' }],
            },
          ],
        },
        variablesSchema: QUOTE_VARIABLES,
      },
    });
    expect(unknown.error?.error.code).toBe('WORK_ITEM_INACTIVE');
    const wrong = await owner().POST('/v1/orgs/{orgId}/templates', {
      ...org,
      body: {
        type: 'quote',
        key: 'quote.wrong',
        name: 'Wrong',
        content: { ...content, serviceCode: 'painting' },
        variablesSchema: QUOTE_VARIABLES,
      },
    });
    expect(wrong.error?.error.code).toBe('WORK_ITEM_WRONG_SERVICE');
  });
});

describe.runIf(partOn(DEFAULT_EDITION, 'catalogue.products'))('catalogue upload templates', () => {
  it('lay out a leaf category’s columns, and follow the category as it changes', async () => {
    const tiles = await admin().POST('/admin/catalogue/categories', {
      body: {
        slug: 'tiles',
        name: 'Tiles',
        legalMetrology: true,
        attributes: [
          {
            key: 'material',
            label: 'Material',
            type: 'enum',
            options: ['ceramic', 'vitrified'],
            level: 'product',
            required: true,
            facet: true,
          },
          {
            key: 'size',
            label: 'Size',
            type: 'text',
            level: 'variant',
            required: true,
            facet: false,
          },
        ],
      } as never,
    });
    expect(tiles.response.status, JSON.stringify(tiles.error)).toBe(201);
    const created = await admin().POST('/v1/platform/templates', {
      body: {
        type: 'catalogue_upload',
        key: 'upload.tiles',
        name: 'Tiles upload',
        content: {
          categoryId: tiles.data!.id,
          help: { sku: 'Your own code for this size and finish.' },
        },
        variablesSchema: { type: 'object' },
      },
    });
    expect(created.response.status, JSON.stringify(created.error)).toBe(201);
    const templateId = created.data!.id;
    await admin().POST('/v1/platform/templates/{templateId}/publish', {
      params: { path: { templateId } },
    });
    const render = async () =>
      (
        await admin().POST('/v1/platform/templates/{templateId}/render', {
          params: { path: { templateId } },
          body: { variables: {} },
        })
      ).data!.document as {
        columns: {
          key: string;
          required: boolean;
          help: string | null;
          options: string[] | null;
        }[];
        csvHeader: string;
        csvExample: string;
      };
    const sheet = await render();
    const col = (key: string) => sheet.columns.find((c) => c.key === key);
    expect(col('attr.material')).toMatchObject({
      required: true,
      options: ['ceramic', 'vitrified'],
    });
    expect(col('var.size')?.required).toBe(true);
    expect(col('mrp_paise')?.required).toBe(true);
    expect(col('sku')?.help).toBe('Your own code for this size and finish.');
    expect(sheet.csvHeader.split(',')).toHaveLength(sheet.columns.length);
    expect(
      sheet.csvExample.split(',')[sheet.columns.findIndex((c) => c.key === 'attr.material')],
    ).toBe('ceramic');

    // A parent category takes no products.
    const child = await admin().POST('/admin/catalogue/categories', {
      body: { slug: 'floor-tiles', name: 'Floor tiles', parentId: tiles.data!.id } as never,
    });
    expect(child.response.status).toBe(201);
    const parent = await admin().POST('/v1/platform/templates', {
      body: {
        type: 'catalogue_upload',
        key: 'upload.parent',
        name: 'Parent',
        content: { categoryId: tiles.data!.id },
        variablesSchema: { type: 'object' },
      },
    });
    expect(parent.error?.error.code).toBe('CATEGORY_NOT_LEAF');
  });
});
