// Custom fields' order, answers and history as pure rules (docs/design/adaptability.md §6.1.3;
// TP-20): the display order and its default, the customer's cut-off and its
// registry check, the rows an answer leaves (a personal value never kept), the history each reader
// sees, and the pins Ops read.
import { describe, expect, it } from 'vitest';
import { CUSTOM_RECORDS } from '../src/custom-records';
import {
  answeredUnder,
  answerRows,
  CustomFieldBody,
  customerMayEdit,
  DEFAULT_POSITION,
  historyFor,
  inDisplayOrder,
  positionOf,
  recordTypeProblems,
  type FieldDef,
  type StoredAnswer,
} from '../src/modules/customise';

const body = (over: Record<string, unknown> = {}) =>
  CustomFieldBody.parse({
    label: 'Field',
    type: 'text',
    personalData: 'none',
    staffRead: ['projects:read'],
    staffWrite: ['projects:manage'],
    ...over,
  });
const def = (field: string, over: Record<string, unknown> = {}, revision = 1): FieldDef => ({
  key: `projects.${field}`,
  field,
  itemId: `cfi_${field}_${revision}`,
  revision,
  body: body(over),
});
const AT = new Date('2026-10-31T06:30:00Z');
const PROJECTS = CUSTOM_RECORDS.find((r) => r.name === 'projects')!;
const QUICK_JOBS = CUSTOM_RECORDS.find((r) => r.name === 'quick_jobs')!;

describe('display order (G6)', () => {
  it('defaults a field’s position and keeps it within range', () => {
    expect(body().position).toBe(DEFAULT_POSITION);
    expect(body({ position: 0 }).position).toBe(0);
    expect(CustomFieldBody.safeParse({ ...body(), position: 1000 }).success).toBe(false);
    expect(CustomFieldBody.safeParse({ ...body(), position: -1 }).success).toBe(false);
    expect(CustomFieldBody.safeParse({ ...body(), position: 1.5 }).success).toBe(false);
  });

  it('sorts by position, then by key, stably for equal positions', () => {
    const fields = [
      def('zeta', { position: 10 }),
      def('beta'),
      def('alpha', { position: 10 }),
      def('gamma', { position: 2 }),
    ];
    expect(inDisplayOrder(fields).map((d) => d.field)).toEqual(['gamma', 'alpha', 'zeta', 'beta']);
    expect(inDisplayOrder([...fields].reverse()).map((d) => d.field)).toEqual([
      'gamma',
      'alpha',
      'zeta',
      'beta',
    ]);
    // The input is left as it was.
    expect(fields[0]!.field).toBe('zeta');
  });

  it('reads a body activated before positions existed as the default', () => {
    const old = def('old');
    const withoutPosition = Object.fromEntries(
      Object.entries(old.body).filter(([name]) => name !== 'position'),
    );
    expect(positionOf({ ...old, body: withoutPosition as typeof old.body })).toBe(DEFAULT_POSITION);
  });
});

describe('the customer’s cut-off (G8)', () => {
  it('lets the customer change a project’s answers until its contract', () => {
    for (const state of ['requested', 'inspected', 'shortlisted', 'quoting']) {
      expect(customerMayEdit(PROJECTS, state)).toBe(true);
    }
    for (const state of ['contracted', 'completed', 'cancelled']) {
      expect(customerMayEdit(PROJECTS, state)).toBe(false);
    }
  });

  it('lets the customer change a quick job’s answers until the professional accepts it', () => {
    expect(customerMayEdit(QUICK_JOBS, 'assigned')).toBe(true);
    expect(customerMayEdit(QUICK_JOBS, 'accepted')).toBe(false);
  });

  it('takes changes in any state on a record without a cut-off', () => {
    const tickets = CUSTOM_RECORDS.find((r) => r.name === 'support_tickets')!;
    expect(customerMayEdit(tickets, 'closed')).toBe(true);
  });

  it('refuses a cut-off naming another state, or on a record without a customer', () => {
    expect(recordTypeProblems([{ ...PROJECTS, customerEditStates: ['signed'] }])).toEqual([
      'projects: customer edit states must be its own states, for its customer',
    ]);
    const leads = CUSTOM_RECORDS.find((r) => r.name === 'crm_leads')!;
    expect(recordTypeProblems([{ ...leads, customerEditStates: [leads.states[0]!] }])).toEqual([
      'crm_leads: customer edit states must be its own states, for its customer',
    ]);
    expect(recordTypeProblems(CUSTOM_RECORDS)).toEqual([]);
  });
});

describe('an answer’s rows (G6, G8, §6.1.1)', () => {
  const plain = def('plot_area', { type: 'decimal' });
  const direct = def('owner_phone', { type: 'phone', personalData: 'direct' });
  const sensitive = def('health_note', { personalData: 'sensitive' });

  it('pins each changed field to its revision, keeping only a plain field’s value', () => {
    const rows = answerRows({
      recordType: 'projects',
      recordId: 'prj_1',
      changed: [plain, direct, sensitive],
      next: { plot_area: 800, owner_phone: '+919876543210', health_note: 'Asthma' },
      by: 'customer',
      byId: 'usr_1',
      at: AT,
    });
    expect(rows).toEqual([
      expect.objectContaining({ field: 'plot_area', itemId: plain.itemId, value: 800 }),
      expect.objectContaining({ field: 'owner_phone', personalData: 'direct', value: null }),
      expect.objectContaining({ field: 'health_note', personalData: 'sensitive', value: null }),
    ]);
    expect(rows.every((r) => r.change === 'set' && r.byKind === 'customer' && r.at === AT)).toBe(
      true,
    );
    expect(JSON.stringify(rows)).not.toContain('9876543210');
    expect(JSON.stringify(rows)).not.toContain('Asthma');
  });

  it('records a cleared value as cleared, with no value', () => {
    const [row] = answerRows({
      recordType: 'projects',
      recordId: 'prj_1',
      changed: [plain],
      next: {},
      by: 'staff',
      byId: 'usr_staff',
      at: AT,
    });
    expect(row).toMatchObject({ change: 'cleared', value: null, byKind: 'staff' });
  });
});

const stored = (over: Partial<StoredAnswer>): StoredAnswer => ({
  field: 'plot_area',
  itemId: 'cfi_plot_area_1',
  revision: 1,
  change: 'set',
  value: 800,
  byKind: 'customer',
  byId: 'usr_1',
  at: AT,
  ...over,
});

describe('the history a reader sees (G8)', () => {
  const plain = def('plot_area', { type: 'decimal', label: 'Plot area' });

  it('shows staff who, by id, and parties only what kind of person', () => {
    const rows = [stored({ byKind: 'staff', byId: 'usr_staff', value: 900 }), stored({})];
    expect(historyFor(rows, [plain], 'staff').map((e) => e.byId)).toEqual(['usr_staff', 'usr_1']);
    const party = historyFor(rows, [plain], 'party');
    expect(party.map((e) => [e.by, e.byId, e.value])).toEqual([
      ['staff', null, 900],
      ['customer', null, 800],
    ]);
    expect(party[0]).toMatchObject({ label: 'Plot area', at: AT.toISOString(), redacted: false });
  });

  it('leaves out fields the reader does not read', () => {
    expect(historyFor([stored({ field: 'risk_note' })], [plain], 'party')).toEqual([]);
  });

  it('shows "changed" for a field holding personal data now, whatever was kept then', () => {
    const raised = def('plot_area', { type: 'decimal', personalData: 'direct' }, 2);
    expect(historyFor([stored({})], [raised], 'staff')[0]).toMatchObject({
      value: null,
      redacted: true,
    });
    const sensitive = def('plot_area', { personalData: 'sensitive' });
    expect(historyFor([stored({ value: null })], [sensitive], 'staff')[0]).toMatchObject({
      value: null,
      redacted: true,
    });
  });

  it('never shows a kept value its field no longer takes', () => {
    const text = def('plot_area', {
      type: 'select',
      validation: { options: [{ value: 'a', label: 'A' }] },
    });
    expect(historyFor([stored({ value: 800 })], [text], 'staff')[0]).toMatchObject({
      value: null,
      redacted: true,
    });
  });

  it('marks a cleared value as cleared, not redacted', () => {
    expect(
      historyFor([stored({ change: 'cleared', value: null })], [plain], 'party')[0],
    ).toMatchObject({ change: 'cleared', value: null, redacted: false });
  });
});

describe('the revision an answer was given under (G6)', () => {
  const now = def('roof', { label: 'Roof material' }, 2);
  const labelAt = () => 'Roof type';

  it('marks an answer given under an older revision, with the label it had', () => {
    const pins = answeredUnder(
      [stored({ field: 'roof', itemId: 'cfi_roof_1', revision: 1 })],
      [now],
      { roof: 'RCC' },
      labelAt,
    );
    expect(pins).toEqual({
      roof: {
        itemId: 'cfi_roof_1',
        revision: 1,
        at: AT.toISOString(),
        editedSince: true,
        labelThen: 'Roof type',
      },
    });
  });

  it('reads no history for an answer under the revision in force', () => {
    let read = 0;
    const pins = answeredUnder(
      [stored({ field: 'roof', itemId: now.itemId, revision: 2 })],
      [now],
      { roof: 'RCC' },
      () => {
        read += 1;
        return 'x';
      },
    );
    expect(pins.roof).toMatchObject({ editedSince: false, labelThen: null });
    expect(read).toBe(0);
  });

  it('gives no label then when it is today’s, and no pin without a value or a reader', () => {
    expect(
      answeredUnder([stored({ field: 'roof' })], [now], { roof: 'RCC' }, () => 'Roof material').roof
        ?.labelThen,
    ).toBeNull();
    expect(answeredUnder([stored({ field: 'roof' })], [now], {}, labelAt)).toEqual({});
    expect(answeredUnder([stored({ field: 'roof' })], [], { roof: 'RCC' }, labelAt)).toEqual({});
  });
});
