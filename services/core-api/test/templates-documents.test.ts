// Document renderers without a database (docs/design/templates.md T1–T6): every seeded type
// renders its example, plan amounts add up to the paisa, contracts refuse logic and blanks,
// checklists judge submissions, views stay within their list.
import { checkVariablesSchema } from '@platform/templating';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  allocate,
  PLATFORM_SEEDS,
  renderDocument,
  validateTemplate,
} from '../src/modules/templates';

const seed = (key: string) => {
  const found = PLATFORM_SEEDS.find((s) => s.key === key);
  if (!found) throw new Error(`no seed ${key}`);
  return found;
};
const render = (key: string, variables: Record<string, unknown> = seed(key).example) =>
  renderDocument(seed(key).type as never, seed(key).content, variables);
const code = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return null;
  } catch (error) {
    return (error as { code?: string }).code;
  }
};

describe('every document seed (T1, T2)', () => {
  it('is valid content and renders its example, the same way twice', async () => {
    for (const s of PLATFORM_SEEDS.filter((s) => s.type !== 'message')) {
      await expect(
        validateTemplate(s.type, s.content, s.variablesSchema),
        s.key,
      ).resolves.toBeUndefined();
      // BOQ templates are read as data by BOQ imports (boq.md §4), not rendered.
      if (s.type !== 'boq') expect(await render(s.key), s.key).toEqual(await render(s.key));
    }
  });

  it('every platform schema is one an organisation may save, so duplicate-and-edit works (SVC-10)', () => {
    for (const s of PLATFORM_SEEDS) {
      expect(checkVariablesSchema(s.variablesSchema), s.key).toEqual({ ok: true });
    }
  });
});

describe('plans (T4)', () => {
  it('give each milestone its share and dates, the last taking the remainder', async () => {
    const plan = await render('plan.tiling.standard', {
      contractValuePaise: '10000001',
      startDate: '2026-11-02',
    });
    expect(plan).toMatchObject({ completesOn: '2026-11-13' });
    expect(
      (plan['milestones'] as { amountPaise: string; startsOn: string; dueOn: string }[]).map(
        (m) => [m.amountPaise, m.startsOn, m.dueOn],
      ),
    ).toEqual([
      ['2000000', '2026-11-02', '2026-11-04'],
      ['4000000', '2026-11-04', '2026-11-08'],
      ['3000000', '2026-11-08', '2026-11-12'],
      ['1000001', '2026-11-12', '2026-11-13'],
    ]);
  });

  it('property: amounts always add up to the contract value exactly', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 13n }),
        fc.array(fc.integer({ min: 1, max: 2000 }), { minLength: 1, maxLength: 20 }),
        (total, weights) => {
          // Shares in basis points that make exactly 10,000.
          const sum = weights.reduce((a, b) => a + b, 0);
          const shares = weights.map((w) => Math.floor((w * 10_000) / sum));
          shares[shares.length - 1]! += 10_000 - shares.reduce((a, b) => a + b, 0);
          const amounts = allocate(total, shares);
          expect(amounts.reduce((a, b) => a + b, 0n)).toBe(total);
          expect(amounts.every((a) => a >= 0n)).toBe(true);
        },
      ),
    );
  });

  it('refuse milestones that do not make 100%', async () => {
    const content = {
      serviceCode: 'tiling',
      milestones: [{ title: 'All', percentBps: 9000, durationDays: 1 }],
    };
    expect(await code(() => validateTemplate('plan', content, { type: 'object' }))).toBe(
      'VALIDATION_FAILED',
    );
  });
});

describe('contracts (T6)', () => {
  it('fill clauses, escape HTML and carry the annexures', async () => {
    const example = seed('contract.service.standard').example;
    const contract = await render('contract.service.standard', {
      ...example,
      customer: { name: 'Priya <script>' },
    });
    const clauses = contract['clauses'] as { body: string }[];
    expect(clauses[0]?.body).toContain('Priya &lt;script&gt;');
    expect(clauses[2]?.body).toContain('₹1,41,600');
    expect(contract['annexures']).toEqual({ quote: example['quote'], plan: example['plan'] });
    // The facilitator position (D10, compliance.md K8): the vendor supplies, the aggregator holds.
    expect(clauses[0]?.body).toContain('is the platform and payment facilitator');
    expect(clauses[0]?.body).toContain('is not a party to the work');
    // TF-02: the company behind the platform, by the identifiers a party can hold it to.
    const legal = (example['brand'] as { legal: Record<string, string> }).legal;
    for (const value of [legal['name'], legal['cin'], legal['pan'], legal['gstin']]) {
      expect(clauses[0]?.body).toContain(value);
    }
    expect(clauses[2]?.body).toContain('a hold with the authorised payment aggregator');
    expect(clauses[2]?.body).toContain('never holds the money itself');
    expect(clauses[5]?.body).toContain('liable for defects');
    expect(
      clauses.every((c) => c.body.endsWith('[Draft: final wording after the legal review.]')),
    ).toBe(true);
  });

  it('refuse a blank where a variable is missing, a missing annexure, and logic in a clause', async () => {
    const { site: _site, ...noSite } = seed('contract.service.standard').example;
    expect(await code(() => render('contract.service.standard', noSite))).toBe('VARIABLES_INVALID');
    const { plan: _plan, ...noPlan } = seed('contract.service.standard').example;
    expect(await code(() => render('contract.service.standard', noPlan))).toBe('VARIABLES_INVALID');
    const withLogic = {
      serviceCode: 'tiling',
      title: 'Contract',
      clauses: [{ heading: 'Price', body: '{{#if discount}}Discounted{{/if}}' }],
    };
    expect(await code(() => validateTemplate('contract', withLogic, { type: 'object' }))).toBe(
      'VALIDATION_FAILED',
    );
    // Whitespace control is no way round the rule: logic and raw (unescaped) output both refused.
    for (const body of [
      '{{~#if discount}}Discounted{{~else~}}Full{{~/if}}',
      '{{~{customer.name}~}}',
      '{{~&customer.name}}',
    ]) {
      const content = { ...withLogic, clauses: [{ heading: 'Price', body }] };
      expect(
        await code(() => validateTemplate('contract', content, { type: 'object' })),
        body,
      ).toBe('VALIDATION_FAILED');
    }
  });

  it('take the rendered quote and plan as they come from their own renderers', async () => {
    const workItem = 'wki_01M4T000000000000000000001';
    const ports = {
      workItems: async () => [
        {
          id: workItem,
          name: 'Floor tiling',
          unit: 'sqft',
          serviceCode: 'tiling',
          status: 'active' as const,
          includesMaterials: false,
        },
      ],
      resolveRates: async () =>
        new Map([
          [workItem, { rateId: 'rte_1', cardId: 'rcd_1', owner: 'platform', ratePaise: 5000n }],
        ]),
      sacRateBps: async () => 1800,
      uploadSchema: async () => {
        throw new Error('unused');
      },
    };
    const quote = await renderDocument(
      'quote',
      {
        serviceCode: 'tiling',
        sections: [{ title: 'Floor', lines: [{ workItemId: workItem, quantity: '100' }] }],
      },
      { city: 'Bengaluru' },
      {
        ports,
        context: { owners: [{ kind: 'platform', id: '' }], at: new Date('2026-10-14T06:00:00Z') },
      },
    );
    const plan = await render('plan.tiling.standard', {
      contractValuePaise: '590000',
      startDate: '2026-11-02',
    });
    const example = seed('contract.service.standard').example;
    const contract = await render('contract.service.standard', { ...example, quote, plan });
    // ₹5,000 + 18% GST, read from the annexed quote itself.
    expect((contract['clauses'] as { body: string }[])[2]?.body).toContain('₹5,900');
    expect(contract['annexures']).toMatchObject({ quote: { total: { amountPaise: '590000' } } });
  });
});

describe('checklists', () => {
  it('render the form, and judge a submission', async () => {
    const form = await render('checklist.inspection.tiling');
    expect(form).toMatchObject({ purpose: 'inspection', itemCount: 8, requiredCount: 5 });
    const judged = await render('checklist.inspection.tiling', {
      answers: {
        site_photos: ['med_01M4T000000000000000000001'],
        power_water: true,
        floor_area: 'eighty',
        old_tiles: 'Burn them',
        level_ok: true,
      },
    });
    expect(judged['submission']).toEqual({
      complete: false,
      problems: [
        { key: 'site_photos', problem: 'too_few_photos' },
        { key: 'floor_area', problem: 'wrong_kind' },
        { key: 'old_tiles', problem: 'not_an_option' },
      ],
    });
    const done = await render('checklist.inspection.painting', {
      answers: {
        site_photos: [
          'med_01M4T000000000000000000001',
          'med_01M4T000000000000000000002',
          'med_01M4T000000000000000000003',
        ],
        power_water: true,
        wall_area: 420,
        dampness: false,
        finish: 'Satin',
      },
    });
    expect(done['submission']).toEqual({ complete: true, problems: [] });
  });

  it('refuse two items with one key', async () => {
    const item = { kind: 'yes_no', key: 'same', label: 'Same item', required: true };
    const content = { purpose: 'inspection', sections: [{ title: 'Site', items: [item, item] }] };
    expect(await code(() => validateTemplate('checklist', content, { type: 'object' }))).toBe(
      'VALIDATION_FAILED',
    );
  });
});

describe('macros and views', () => {
  it('fill a macro’s reply and keep its actions', async () => {
    expect(await render('macro.escalate.payment_issue')).toEqual({
      title: 'Escalate a payment issue',
      reply:
        'Hi Priya, we have passed your payment question about ORD-2026-000123 to our finance team, who will reply within one working day.',
      actions: [{ kind: 'escalate', team: 'finance' }],
    });
  });

  it('give a view’s query, and refuse filters or columns its list does not have', async () => {
    expect(await render('view.crm.unanswered')).toMatchObject({
      path: '/admin/crm/leads',
      href: '/admin/crm/leads?overdue=true',
    });
    const base = seed('view.crm.unanswered').content;
    for (const bad of [
      { ...base, filters: { colour: 'red' } },
      { ...base, filters: { status: 'maybe' } },
      { ...base, columns: ['salary'] },
      { ...base, sort: { field: 'salary', direction: 'asc' } },
    ]) {
      expect(await code(() => validateTemplate('view', bad, { type: 'object' }))).toBe(
        'VALIDATION_FAILED',
      );
    }
  });
});
